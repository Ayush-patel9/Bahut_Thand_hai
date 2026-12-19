import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from './api.mjs';
import { analyticsReport, addDays, dayOf, readFilters, scenarioFor, MIN_HISTORY_DAYS } from './analytics.mjs';
import { analyticsCsv, analyticsPdf } from './analytics-export.mjs';
import { applyCommand, initialWorkspace, workspaceView } from './domain.mjs';
import { sampleWorkspace } from './sample.mjs';

const at = (base, minutes) => new Date(Date.parse(base) + minutes * 60_000).toISOString();
// 10:00 India time on 10 December 2026.
const T0 = '2026-12-10T04:30:00.000Z';
const NOW = '2026-12-12T12:00:00.000Z';

function step(state, command, now) {
  return applyCommand(state, { id: randomUUID(), ...command }, now);
}

// A small drive with known receipts: 18 blankets (later corrected to 16) and 10 jackets delivered, one missed pickup.
function knownDrive() {
  let w = initialWorkspace('empty', T0);
  const blankets = randomUUID();
  const jackets = randomUUID();
  const shelterA = randomUUID();
  const shelterB = randomUUID();
  w = step(w, { id: blankets, type: 'add-stock', name: 'Depot North', area: 'North', item: 'Blankets', quantity: 50, inspected: true }, T0);
  w = step(w, { id: jackets, type: 'add-stock', name: 'Depot East', area: 'East', item: 'Jackets', size: 'Adult M', quantity: 20, inspected: true }, T0);
  w = step(w, { id: shelterA, type: 'add-request', name: 'Shelter A', area: 'North', item: 'Blankets', quantity: 30, priority: 'Urgent', neededBy: at(T0, 600) }, at(T0, 60));
  const first = randomUUID();
  w = step(w, { id: first, type: 'claim', stockId: blankets, requestId: shelterA, quantity: 20, capacity: 25, volunteer: 'Asha', pickupBy: at(T0, 180) }, at(T0, 90));
  w = step(w, { type: 'collect', targetId: first }, at(T0, 120));
  w = step(w, { type: 'deliver', targetId: first, received: 18 }, at(T0, 150));
  const missed = randomUUID();
  w = step(w, { id: missed, type: 'claim', stockId: blankets, requestId: shelterA, quantity: 10, capacity: 10, volunteer: 'Meera', pickupBy: at(T0, 230) }, at(T0, 200));
  w = step(w, { type: 'reopen', targetId: missed }, at(T0, 240));
  const day2 = '2026-12-11T05:00:00.000Z';
  w = step(w, { id: shelterB, type: 'add-request', name: 'Shelter B', area: 'East', item: 'Jackets', size: 'Adult M', quantity: 10, priority: 'Normal' }, day2);
  const second = randomUUID();
  w = step(w, { id: second, type: 'claim', stockId: jackets, requestId: shelterB, quantity: 10, capacity: 10, volunteer: 'Kabir', pickupBy: at(day2, 120) }, at(day2, 10));
  w = step(w, { type: 'collect', targetId: second }, at(day2, 70));
  w = step(w, { type: 'deliver', targetId: second, received: 10 }, at(day2, 100));
  w = step(w, { type: 'correct-receipt', targetId: first, expectedRevision: 0, received: 16, reason: 'Shelter recounted the bundle' }, at(day2, 200));
  return { w, first, shelterA };
}

test('dashboard totals and both exports match the known receipts', () => {
  const { w } = knownDrive();
  const report = analyticsReport(w, readFilters({ from: '2026-12-10', to: '2026-12-12' }, NOW), NOW);
  const receipts = w.pickups.filter((p) => p.status === 'delivered').reduce((total, p) => total + p.received, 0);
  assert.equal(receipts, 26);
  assert.equal(report.totals.delivered, receipts, 'delivered total equals the receipts, after the correction');
  assert.deepEqual(report.daily.map((d) => [d.day, d.donated, d.delivered, d.requested, d.claims, d.expiries]), [
    ['2026-12-10', 70, 16, 30, 2, 1],
    ['2026-12-11', 0, 10, 10, 1, 0],
    ['2026-12-12', 0, 0, 0, 0, 0],
  ]);
  const metric = Object.fromEntries(report.metrics.map((m) => [m.id, m.value]));
  assert.deepEqual(metric, { donated: 70, delivered: 26, requested: 40, fulfilment: 65, onTime: 100, pickupTime: 45, deliveryTime: 30, expiries: 1,
    utilisation: Math.round((40 / 45) * 1000) / 10 });
  for (const m of report.metrics) {
    assert.ok(m.window && m.calculation.length > 20, `${m.id} states its window and calculation`);
  }
  assert.deepEqual(report.priorities.map((p) => [p.priority, p.requests, p.requested, p.delivered, p.fulfilment]),
    [['Urgent', 1, 30, 16, 53.3], ['High', 0, 0, 0, null], ['Normal', 1, 10, 10, 100]]);
  assert.equal(report.priorities[0].firstDeliveryHours, 1.5);
  assert.deepEqual(report.volunteers.rows.map((r) => [r.name, r.trips, r.completed, r.items, r.capacity]),
    [['Asha', 1, 1, 20, 25], ['Kabir', 1, 1, 10, 10], ['Meera', 1, 0, 10, 10]]);
  assert.equal(report.synthetic, false);

  // CSV: the daily total row and the metric rows carry exactly the dashboard figures.
  const csv = analyticsCsv(report);
  const rows = csv.split('\r\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replaceAll('""', '"')));
  assert.deepEqual(rows.find((row) => row[0] === 'Total'), ['Total', '70', '26', '40', '3', '1']);
  assert.deepEqual(rows.find((row) => row[0] === 'Items delivered').slice(0, 3), ['Items delivered', '26', 'items']);
  assert.ok(rows.findIndex((row) => row[0] === 'ESTIMATES (projections, not observed results)') > rows.findIndex((row) => row[0] === 'OBSERVED RESULTS'));

  // PDF: a structurally valid file whose cross-reference offsets point at their objects.
  const pdf = Buffer.from(analyticsPdf(report)).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4\n') && pdf.endsWith('%%EOF\n'));
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(start, start + 4), 'xref');
  const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((offset, index) => assert.ok(pdf.startsWith(`${index + 1} 0 obj`, offset), `object ${index + 1} offset`));
  assert.match(pdf, /\(Items delivered\) Tj[\s\S]*\(26 items\) Tj/);
  assert.match(pdf, /\(ESTIMATES\) Tj/);
});

test('an empty drive and a short history report zeros and say there is not enough data', () => {
  const empty = analyticsReport(initialWorkspace('empty', NOW), readFilters({}, NOW), NOW);
  assert.equal(empty.range.days, 14);
  assert.equal(empty.range.to, dayOf(NOW));
  assert.ok(empty.daily.every((d) => d.donated + d.delivered + d.requested + d.claims + d.expiries === 0));
  assert.equal(empty.forecast.status, 'insufficient');
  assert.match(empty.forecast.reason, /0 days of history/);
  assert.ok(empty.metrics.filter((m) => m.unit === '%' || m.unit === 'min').every((m) => m.value === null), 'rates are n/a, never 0%');
  assert.match(analyticsCsv(empty), /Not enough history/);
  assert.ok(analyticsPdf(empty).length > 1000);

  // Two days of requests: still not enough for a forecast or a run-out date.
  const { w } = knownDrive();
  const short = analyticsReport(w, readFilters({}, NOW), NOW);
  assert.equal(short.forecast.status, 'insufficient');
  assert.ok(short.runout.every((row) => row.status !== 'estimate'));
});

test('rerouted deliveries keep one claim and use the original request for claim metrics', () => {
  const { w, first, shelterA } = knownDrive();
  const pickup = w.pickups.find(({ id }) => id === first);
  const alternate = { ...w.requests.find(({ id }) => id === shelterA), id: randomUUID(), name: 'Alternate' };
  w.requests.push(alternate);
  w.pickups.splice(w.pickups.indexOf(pickup), 1,
    { ...pickup, id: randomUUID(), quantity: 10, received: 8, revision: { rootId: first, previousId: first, fromRequestId: shelterA } },
    { ...pickup, id: randomUUID(), quantity: 10, received: 8, requestId: alternate.id, revision: { rootId: first, previousId: first, fromRequestId: shelterA } });

  const report = analyticsReport(w, readFilters({}, NOW), NOW);
  assert.equal(report.totals.claims, 3);
  assert.equal(report.totals.delivered, 26);
  assert.equal(report.timing.pickup.count, 2);
  assert.deepEqual(report.volunteers.rows.find(({ name }) => name === 'Asha'),
    { name: 'Asha', trips: 1, completed: 1, items: 20, capacity: 25, loadFactor: 80, onTime: 100 });
  const filtered = analyticsReport(w, readFilters({ shelter: alternate.name }, NOW), NOW);
  assert.equal(filtered.totals.claims, 0);
  assert.equal(filtered.totals.delivered, 8);
});

test('shortages only count stock that fits the requested sizes', () => {
  let w = initialWorkspace('empty', T0);
  w = step(w, { type: 'add-stock', name: 'Depot', area: 'East', item: 'Jackets', size: 'Adult M', quantity: 50, inspected: true }, T0);
  w = step(w, { type: 'add-request', name: 'Shelter A', area: 'East', item: 'Jackets', size: 'Adult M', quantity: 10, priority: 'Normal' }, T0);
  w = step(w, { type: 'add-request', name: 'Shelter B', area: 'East', item: 'Jackets', size: 'Adult L', quantity: 20, priority: 'Normal' }, T0);
  const { shortages } = analyticsReport(w, readFilters({}, NOW), NOW);
  assert.deepEqual(shortages, [{ locality: 'East', item: 'Jackets', need: 30, available: 10, shortage: 20 }]);
});

test('the seven-day forecast follows its stated method and labels each weather day', () => {
  const today = '2026-12-20';
  const now = '2026-12-20T06:30:00.000Z';
  let w = initialWorkspace('empty', now);
  // Requests on 10 of the last 12 days: 12 items a day, except 24 on two days.
  for (let back = 12; back >= 1; back--) {
    if (back === 4 || back === 9) continue;
    const created = `${addDays(today, -back)}T05:00:00.000Z`;
    w = step(w, { type: 'add-request', name: 'Shelter ' + back, area: 'North', item: 'Blankets', quantity: back === 2 || back === 6 ? 24 : 12, priority: 'High' }, created);
  }
  // Today's request is ignored: the day is incomplete.
  w = step(w, { type: 'add-request', name: 'Late', area: 'North', item: 'Blankets', quantity: 500, priority: 'High' }, now);
  const values = Array.from({ length: 12 }, (_, i) => [4, 9].includes(12 - i) ? 0 : [2, 6].includes(12 - i) ? 24 : 12);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const spread = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);

  const typical = analyticsReport(w, readFilters({}, now), now).forecast;
  assert.equal(typical.status, 'estimate');
  assert.equal(typical.historyDays, 12);
  assert.equal(typical.activeDays, 10);
  assert.equal(typical.baseline, Math.round(mean * 10) / 10);
  assert.equal(typical.days.length, 7);
  assert.equal(typical.days[0].day, '2026-12-21');
  assert.ok(typical.days.every((d) => d.expected === Math.round(mean) && d.low === Math.round(mean - spread) && d.high === Math.round(mean + spread)));

  const weather = [{ day: '2026-12-21', minimum: 2.5 }, { day: '2026-12-22', minimum: 7 }, { day: '2026-12-23', minimum: 18 }];
  const forecast = analyticsReport(w, readFilters({ scenario: 'weather', weather }, now), now).forecast;
  assert.deepEqual(forecast.days.slice(0, 4).map((d) => [d.scenario, d.expected, d.assumed ?? false]), [
    ['severe', Math.round(mean * 1.6), false], ['cold', Math.round(mean * 1.3), false], ['mild', Math.round(mean * 0.85), false], ['typical', Math.round(mean), true]]);
  assert.deepEqual([scenarioFor(3.9), scenarioFor(4), scenarioFor(10), scenarioFor(15), scenarioFor(15.1)], ['severe', 'cold', 'typical', 'typical', 'mild']);

  // A filter that leaves fewer than three active days falls back to "not enough data".
  const filtered = analyticsReport(w, readFilters({ item: 'Jackets' }, now), now).forecast;
  assert.equal(filtered.status, 'insufficient');
  assert.ok(MIN_HISTORY_DAYS === 7);
});

test('filters narrow every section and malformed filters are refused', () => {
  const { w } = knownDrive();
  const jackets = analyticsReport(w, readFilters({ from: '2026-12-10', to: '2026-12-12', item: 'Jackets' }, NOW), NOW);
  assert.deepEqual([jackets.totals.donated, jackets.totals.delivered, jackets.totals.requested], [20, 10, 10]);
  assert.ok(jackets.shortages.every((row) => row.item === 'Jackets'));
  const north = analyticsReport(w, readFilters({ from: '2026-12-10', to: '2026-12-12', locality: ' north ' }, NOW), NOW);
  assert.deepEqual([north.totals.donated, north.totals.delivered], [50, 16]);
  const shelter = analyticsReport(w, readFilters({ from: '2026-12-10', to: '2026-12-12', shelter: 'Shelter B' }, NOW), NOW);
  assert.equal(shelter.totals.delivered, 10);
  assert.equal(shelter.totals.donated, 70, 'donations are not tied to a shelter');
  assert.match(shelter.notes.join(' '), /shelter filter does not narrow/);
  const day1 = analyticsReport(w, readFilters({ from: '2026-12-11', to: '2026-12-11' }, NOW), NOW);
  assert.deepEqual([day1.totals.delivered, day1.totals.requested, day1.range.days], [10, 10, 1]);
  assert.deepEqual(day1.options.items, ['Blankets', 'Jackets']);

  for (const bad of [{ from: '2026-12-12', to: '2026-12-10' }, { from: '2026-02-30' }, { to: '12/10/2026' }, { from: '2026-01-01', to: '2026-12-12' },
    { to: '2026-12-13' }, { scenario: 'blizzard' }, { scenario: 'constructor' }, { scenario: 'weather' },
    { weather: [{ day: '2026-12-13', minimum: 'cold' }] }, { item: 'x'.repeat(31) }, { locality: 'a\nb' }, []]) {
    assert.throws(() => readFilters(bad, NOW), /filter|date|range|scenario|weather|object/i, JSON.stringify(bad));
  }
});

test('the run-out estimate divides available stock by the daily delivery rate', () => {
  let w = initialWorkspace('empty', T0);
  const lot = randomUUID();
  w = step(w, { id: lot, type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 200, inspected: true }, T0);
  for (let day = 0; day < 4; day++) {
    const base = at(T0, day * 1440);
    const need = randomUUID();
    const pickup = randomUUID();
    w = step(w, { id: need, type: 'add-request', name: 'S' + day, area: 'North', item: 'Blankets', quantity: 10, priority: 'High' }, base);
    w = step(w, { id: pickup, type: 'claim', stockId: lot, requestId: need, quantity: 10, volunteer: 'V', pickupBy: at(base, 60) }, at(base, 5));
    w = step(w, { type: 'collect', targetId: pickup }, at(base, 20));
    w = step(w, { type: 'deliver', targetId: pickup, received: 10 }, at(base, 40));
  }
  const now = at(T0, 4 * 1440);
  const report = analyticsReport(w, readFilters({ from: '2026-12-10', to: '2026-12-14' }, now), now);
  const row = report.runout.find((r) => r.item === 'Blankets');
  assert.deepEqual([row.status, row.available, row.perDay, row.daysLeft, row.date], ['estimate', 160, 8, 20, addDays(dayOf(now), 20)]);
});

test('the sample drive is consistent, deterministic and always flagged as synthetic', () => {
  const now = '2026-12-19T12:00:00.000Z';
  const a = sampleWorkspace(now);
  assert.deepEqual(sampleWorkspace(now), a, 'same seed and time give the same drive');
  assert.equal(a.mode, 'demo');
  assert.match(a.title, /synthetic/);
  const view = workspaceView(a, undefined, now);
  assert.ok(view.stock.every((s) => s.available >= 0), 'no lot is over-committed');
  assert.ok(view.requests.every((r) => r.delivered <= r.quantity), 'no request is over-served');
  assert.ok(a.pickups.length <= 180 && a.stock.length <= 60 && a.requests.length <= 60);
  assert.ok(a.pickups.every((p) => p.claimedAt <= now && (!p.receipt || p.receipt.at <= now)), 'nothing is dated in the future');
  const report = analyticsReport(a, readFilters({ from: addDays(dayOf(now), -27), to: dayOf(now) }, now), now);
  assert.equal(report.synthetic, true);
  assert.equal(report.totals.delivered, view.pickups.filter((p) => p.status === 'delivered').reduce((t, p) => t + (p.received ?? p.quantity), 0));
  assert.equal(report.forecast.status, 'estimate');
  assert.match(analyticsCsv(report), /not field impact/);
});

// An in-memory store with the same contract as the file and DynamoDB adapters.
function memoryStore() {
  const items = new Map();
  return {
    mode: 'test',
    get: async (id) => structuredClone(items.get(id)),
    put: async (id, data, version) => {
      if (items.get(id)?.version !== version) return false;
      items.set(id, structuredClone(data));
      return true;
    },
    remove: async (id) => { items.delete(id); },
  };
}

test('only coordinators and demo users can read analytics, and only for their own drive', async () => {
  const store = memoryStore();
  const call = async (path, body, key, method = 'POST') => {
    const response = await api({ method, path, body: body === undefined ? '' : JSON.stringify(body), authorization: key && 'Bearer ' + key }, store);
    return { status: response.statusCode, ...JSON.parse(response.body) };
  };
  const created = await call('/api/workspaces', { mode: 'empty' });
  const other = await call('/api/workspaces', { mode: 'empty' });
  const path = `/api/workspaces/${created.id}`;
  const stockId = randomUUID();
  const requestId = randomUUID();
  const act = (key, command) => call(path + '/actions', { id: randomUUID(), ...command }, key);
  await act(created.key, { id: stockId, type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 30, inspected: true });
  await act(created.key, { id: requestId, type: 'add-request', name: 'Shelter', area: 'North', item: 'Blankets', quantity: 10, priority: 'High' });
  const volunteer = randomUUID();
  const shelter = randomUUID();
  await act(created.key, { type: 'invite', key: volunteer, inviteRole: 'volunteer' });
  await act(created.key, { type: 'invite', key: shelter, inviteRole: 'shelter', scope: requestId });

  const ok = await call(path + '/analytics', {}, created.key);
  assert.equal(ok.status, 200);
  assert.equal(ok.analytics.totals.donated, 30);
  assert.equal(ok.analytics.synthetic, false);
  for (const key of [volunteer, shelter]) assert.equal((await call(path + '/analytics', {}, key)).status, 403);
  assert.equal((await call(path + '/analytics', {}, other.key)).status, 403, 'another drive’s coordinator cannot read it');
  assert.equal((await call(path + '/analytics', {}, undefined)).status, 403);
  assert.equal((await call(path + '/analytics', undefined, created.key, 'GET')).status, 405);
  assert.equal((await call(path + '/analytics', { from: '2026-13-01' }, created.key)).status, 400);
  const bad = await api({ method: 'POST', path: path + '/analytics', body: 'not json', authorization: 'Bearer ' + created.key }, store);
  assert.equal(bad.statusCode, 400);

  const sample = await call('/api/workspaces', { mode: 'history' });
  assert.equal(sample.status, 201);
  const report = await call(`/api/workspaces/${sample.id}/analytics`, { scenario: 'cold' });
  assert.equal(report.status, 200);
  assert.equal(report.analytics.synthetic, true);
  assert.equal(report.analytics.forecast.status, 'estimate');
  assert.ok(report.analytics.forecast.days.every((d) => d.scenario === 'cold'));
  const demo = await call('/api/workspaces', { mode: 'demo' });
  assert.equal((await call(`/api/workspaces/${demo.id}/analytics`, {})).analytics.synthetic, true);
});
