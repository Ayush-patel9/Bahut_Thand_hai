import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from './api.mjs';

const future = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

async function drive() {
  const items = new Map();
  const store = {
    mode: 'test', items,
    get: async (id) => structuredClone(items.get(id)),
    remove: async (id) => { items.delete(id); },
    put: async (id, data, version) => {
      if (items.get(id)?.version !== version) return false;
      items.set(id, structuredClone(data));
      return true;
    },
  };
  const call = async (path, body, key, method = body ? 'POST' : 'GET') => {
    const response = await api({ method, path, body: body && JSON.stringify(body), authorization: key && 'Bearer ' + key }, store);
    return { status: response.statusCode, ...JSON.parse(response.body) };
  };
  const { id, key } = await call('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const state = () => items.get(id);
  const send = (token, type, fields = {}) => call(path + '/actions', { id: randomUUID(), type, planVersion: state().version, ...fields }, token);
  const act = async (token, type, fields = {}, expected = 200) => {
    const result = await send(token, type, fields);
    assert.equal(result.status, expected, `${type}: ${result.error}`);
    return result.workspace;
  };
  const read = async (token) => (await call(path, null, token));
  const volunteer = async (name, extra = {}) => {
    const token = randomUUID(), actor = randomUUID();
    const result = await call(path + '/actions', { id: actor, type: 'add-volunteer', planVersion: state().version, key: token, name, transport: 'Van', capacity: 60, ...extra }, key);
    assert.equal(result.status, 200, result.error);
    return { token, actor };
  };
  const stock = async (name, quantity) => {
    const stockId = randomUUID(), requestId = randomUUID();
    const row = { name, quantity, area: name, item: 'Blankets' };
    await act(key, 'add-stock', { ...row, id: stockId, inspected: true });
    await act(key, 'add-request', { ...row, id: requestId, priority: 'High', neededBy: future(240) });
    return { stockId, requestId, quantity, capacity: quantity, pickupBy: future(60), volunteer: name };
  };
  return { key, id, path, items, store, state, call, send, act, read, volunteer, stock };
}


import { mapHeaders, fingerprint } from './records.mjs';
import { initialWorkspace, previewImport } from './domain.mjs';

const when = (hours) => new Date(Date.now() + hours * 3600000 + 5.5 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const stockRow = (n, extra = {}) => ({ name: `Depot ${n}`, area: `Area ${n}`, item: 'Blankets', quantity: String(10 + n), inspected: 'yes', ...extra });
const requestRow = (n, extra = {}) => ({ name: `Shelter ${n}`, area: `Area ${n}`, item: 'Blankets', quantity: String(5 + n), priority: 'High', neededBy: when(8), ...extra });
const bulk = (d, kind, rows, extra = {}, expected = 200) => d.act(d.key, 'import-records', { kind, rows, fileName: 'donations.csv', ...extra }, expected);

test('a valid stock import adds every row, records history and previews exactly what the server does', async () => {
  const d = await drive();
  const rows = [stockRow(1), stockRow(2, { item: 'blankets', inspected: '' }), stockRow(3, { item: 'JACKETS', size: 'adult m', latitude: '28.61', longitude: '77.2' })];
  const preview = previewImport(d.state(), 'stock', rows, {}, new Date().toISOString());
  assert.deepEqual([preview.ok, preview.errors, preview.duplicates, preview.importable], [3, 0, 0, 3]);
  const view = await bulk(d, 'stock', rows);
  assert.equal(view.stock.length, 3);
  const jackets = view.stock.find((s) => s.item === 'Jackets');
  assert.deepEqual([jackets.size, jackets.mapPoint, jackets.inspected], ['Adult M', [28.61, 77.2], true]);
  assert.equal(view.stock.find((s) => s.name === 'Depot 2').inspected, false, 'blank means not yet inspected');
  assert.equal(view.imports.length, 1);
  assert.deepEqual([view.imports[0].kind, view.imports[0].added, view.imports[0].units, view.imports[0].fileName], ['stock', 3, 11 + 12 + 13, 'donations.csv']);
  assert.match(view.imports[0].fingerprint, /^[0-9a-f]{14}$/, 'the browser uses it to warn about a repeated file');
  assert.match(view.activity[0].message, /Imported 3 stock rows \(36 items\) from donations\.csv/);
  assert.ok(view.stock.every((s) => s.importId === view.imports[0].id));
});

test('malformed imports are rejected with row numbers and change nothing', async () => {
  const d = await drive();
  await d.act(d.key, 'add-stock', { id: randomUUID(), name: 'Seed', area: 'Seed', item: 'Blankets', quantity: 7, inspected: true });
  const before = structuredClone(d.state());
  const rows = [stockRow(1), stockRow(2, { quantity: '0' }), stockRow(3, { item: 'Hats' }), stockRow(4, { item: 'Jackets' }),
    stockRow(5, { size: 'Adult M' }), stockRow(6, { name: '=HYPERLINK("x")' }), stockRow(7, { latitude: '28' }), stockRow(8, { quantity: '12.5' }),
    stockRow(9, { inspected: 'maybe' }), stockRow(10, { name: 'a\tb' })];
  const failure = await d.send(d.key, 'import-records', { kind: 'stock', rows, fileName: 'bad.csv' });
  assert.equal(failure.status, 400);
  assert.match(failure.error, /9 rows have errors, so nothing was imported\. Row 3: Quantity/);
  assert.deepEqual(d.state(), before, 'the stored workspace is untouched, including its version');
  const preview = previewImport(d.state(), 'stock', rows, {}, new Date().toISOString());
  assert.deepEqual(preview.rows.filter((r) => r.status === 'error').map((r) => r.row), [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.match(preview.rows[2].errors[0], /Hats/);
  assert.match(preview.rows[3].errors[0], /need a size/);
  assert.match(preview.rows[4].errors[0], /do not use sizes/);
  assert.match(preview.rows[5].errors[0], /cannot start with/);
  // The coordinator can instead import only the good rows.
  const partial = await bulk(d, 'stock', rows, { skipInvalid: true });
  assert.equal(partial.stock.length, 2);
  assert.equal(partial.imports[0].invalid, 9);
  assert.equal(partial.imports[0].skipped, 9);
  assert.equal((await d.send(d.key, 'import-records', { kind: 'stock', rows: [], fileName: 'empty.csv' })).status, 400);
  assert.equal((await d.send(d.key, 'import-records', { kind: 'pickups', rows })).status, 400);
  assert.equal((await d.send(d.key, 'import-records', { kind: 'stock', rows: 'nope' })).status, 400);
});

test('request rows need real deadlines and priorities', async () => {
  const d = await drive();
  const rows = [requestRow(1), requestRow(2, { neededBy: '2020-01-01 10:00' }), requestRow(3, { priority: 'asap' }), requestRow(4, { neededBy: 'tomorrow' }),
    requestRow(5, { neededBy: '', priority: '' }), requestRow(6, { neededBy: '25/12/2099 09:30' })];
  const preview = previewImport(d.state(), 'requests', rows, {}, new Date().toISOString());
  assert.deepEqual(preview.rows.map((r) => r.status), ['ok', 'error', 'error', 'error', 'ok', 'ok']);
  assert.match(preview.rows[1].errors[0], /already passed/);
  const view = await bulk(d, 'requests', rows, { skipInvalid: true });
  assert.equal(view.requests.length, 3);
  const undated = view.requests.find((r) => r.name === 'Shelter 5');
  assert.deepEqual([undated.priority, undated.neededBy], ['Normal', null]);
  assert.equal(view.requests.find((r) => r.name === 'Shelter 6').neededBy, '2099-12-25T04:00:00.000Z', 'dates are read as IST');
});

test('impossible calendar dates and clock times are rejected instead of rolling into the next month', () => {
  const now = new Date().toISOString();
  const bad = ['31/02/2099 10:00', '2099-02-29', '2099-04-31 09:00', '2099-13-01', '00/01/2099', '2099-12-25 24:00', '2099-12-25 10:60', '2099-02-30T10:00:00Z'];
  const good = ['29/02/2096 10:00', '2096-02-29', '2099-12-31 23:59', '2099-04-30T10:00:00+05:30'];
  const preview = previewImport(initialWorkspace('empty', now), 'requests', [...bad, ...good].map((neededBy, n) => requestRow(n, { neededBy })), {}, now);
  assert.deepEqual(preview.rows.map((r) => r.status), [...bad.map(() => 'error'), ...good.map(() => 'ok')]);
  for (const row of preview.rows.slice(0, bad.length)) assert.match(row.errors.join(' '), /real date/);
});

test('duplicates are flagged inside the file and against existing records, and skipped unless allowed', async () => {
  const d = await drive();
  await bulk(d, 'stock', [stockRow(1), stockRow(2)]);
  const rows = [stockRow(1, { name: ' depot 1 ', item: 'blankets' }), stockRow(3), stockRow(3), stockRow(4)];
  const preview = previewImport(d.state(), 'stock', rows, {}, new Date().toISOString());
  assert.deepEqual(preview.rows.map((r) => r.status), ['duplicate', 'ok', 'duplicate', 'ok']);
  assert.ok(preview.rows[0].duplicateOf.id);
  assert.equal(preview.rows[2].duplicateOf.row, 3);
  let view = await bulk(d, 'stock', rows);
  assert.equal(view.stock.length, 4, 'two new rows, both duplicates skipped');
  assert.deepEqual([view.imports[0].added, view.imports[0].duplicates, view.imports[0].skipped], [2, 2, 2]);
  const again = [stockRow(1), stockRow(8)];
  view = await bulk(d, 'stock', again, { allowDuplicates: true });
  assert.equal(view.stock.length, 6, 'allowed duplicates are added');
});

test('retries and repeated files never import twice', async () => {
  const d = await drive();
  const rows = [stockRow(1), stockRow(2)];
  const command = { id: randomUUID(), type: 'import-records', kind: 'stock', rows, fileName: 'a.csv', planVersion: d.state().version };
  const first = await d.call(d.path + '/actions', command, d.key);
  assert.equal(first.status, 200);
  const version = d.state().version;
  const retry = await d.call(d.path + '/actions', command, d.key);
  assert.equal(retry.status, 200, 'the same command id is idempotent');
  assert.equal(d.state().version, version);
  assert.equal(d.state().stock.length, 2);
  const repeat = await d.send(d.key, 'import-records', { kind: 'stock', rows, fileName: 'a-copy.csv', allowDuplicates: true });
  assert.equal(repeat.status, 409);
  assert.match(repeat.error, /already imported as “a\.csv”/);
  assert.equal(d.state().stock.length, 2);
  const forced = await d.send(d.key, 'import-records', { kind: 'stock', rows, fileName: 'a-copy.csv', allowDuplicates: true, repeat: true });
  assert.equal(forced.status, 200, 'an explicit repeat is allowed');
  // Row order and letter case do not make it a different file.
  assert.equal(fingerprint('stock', [{ name: 'A', quantity: '1' }]), fingerprint('stock', [{ name: ' a ', quantity: 1 }]));
  // Two coordinators importing at once: exactly one wins.
  const d2 = await drive();
  const same = [stockRow(1)];
  const results = await Promise.all([1, 2, 3].map(() => d2.send(d2.key, 'import-records', { kind: 'stock', rows: same, fileName: 'x.csv' })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(d2.state().stock.length, 1);
});

test('oversized and over-capacity imports are refused before anything is written', async () => {
  const d = await drive();
  const many = Array.from({ length: 201 }, (_, n) => stockRow(n));
  const tooMany = await d.send(d.key, 'import-records', { kind: 'stock', rows: many });
  assert.equal(tooMany.status, 409);
  assert.match(tooMany.error, /at most 200/);
  await bulk(d, 'stock', Array.from({ length: 55 }, (_, n) => stockRow(n)));
  const before = structuredClone(d.state());
  const over = await d.send(d.key, 'import-records', { kind: 'stock', rows: Array.from({ length: 10 }, (_, n) => stockRow(100 + n)) });
  assert.equal(over.status, 409);
  assert.match(over.error, /5 more fit/);
  assert.deepEqual(d.state(), before);
  // Storage guard: a document near the limit takes no further import.
  const full = await drive();
  const doc = full.state();
  doc.pledges = Array.from({ length: 1260 }, (_, n) => ({ id: 'p' + n, stockId: 'x', quantity: 1, status: 'resolved', at: 'x'.repeat(200) }));
  full.items.set(full.id, doc);
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  assert.ok(bytes > 280000 && bytes < 349000, String(bytes));
  const heavy = await full.send(full.key, 'import-records', { kind: 'stock', rows: Array.from({ length: 100 }, (_, n) => stockRow(n, { name: 'x'.repeat(80), area: 'y'.repeat(55) + String(n).padStart(3, '0') })) });
  assert.ok([409].includes(heavy.status), heavy.error);
  assert.equal(full.state().stock.length, 0);
});

test('only coordinators can import, archive or change the catalog; others see no import history', async () => {
  const d = await drive();
  await bulk(d, 'stock', [stockRow(1)]);
  const v = await d.volunteer('Ana');
  const s = randomUUID();
  const { requestId } = await d.stock('North', 5);
  await d.act(d.key, 'invite', { key: s, inviteRole: 'shelter', scope: requestId });
  const target = d.state().stock[0].id;
  for (const token of [v.token, s]) {
    assert.equal((await d.send(token, 'import-records', { kind: 'stock', rows: [stockRow(9)] })).status, 403);
    assert.equal((await d.send(token, 'archive-record', { kind: 'stock', targetId: target })).status, 403);
    assert.equal((await d.send(token, 'restore-record', { kind: 'stock', targetId: target })).status, 403);
    assert.equal((await d.send(token, 'set-catalog', { action: 'add-size', name: 'XXL' })).status, 403);
    assert.equal((await d.send(token, 'rename-workspace', { title: 'Mine' })).status, 403);
    assert.deepEqual((await d.read(token)).workspace.imports, []);
  }
  assert.equal((await d.read(d.key)).workspace.imports.length, 1);
  assert.equal((await d.call(d.path)).status, 403, 'anonymous callers see nothing');
});

test('archiving protects reservations, collected loads and receipts, and archived records leave the plan', async () => {
  const d = await drive();
  const lot = await d.stock('North', 30);
  const v = await d.volunteer('Ana');
  await d.act(v.token, 'claim', { stockId: lot.stockId, requestId: lot.requestId, quantity: 30, capacity: 60, pickupBy: future(60), volunteer: 'Ana' });
  const pickupId = d.state().pickups[0].id;
  const refuse = async (kind, targetId, pattern) => {
    const before = structuredClone(d.state());
    const r = await d.send(d.key, 'archive-record', { kind, targetId });
    assert.equal(r.status, 409);
    assert.match(r.error, pattern);
    assert.deepEqual(d.state(), before);
  };
  await refuse('stock', lot.stockId, /1 live pickup \(Ana\) still reserve or carry this stock/);
  await refuse('request', lot.requestId, /still deliver to this shelter/);
  await d.act(v.token, 'collect', { targetId: pickupId });
  await refuse('stock', lot.stockId, /live pickup/);
  await refuse('request', lot.requestId, /live pickup/);
  const code = (await d.read(v.token)).workspace.pickups[0].handoff;
  const sk = randomUUID();
  await d.act(d.key, 'invite', { key: sk, inviteRole: 'shelter', scope: lot.requestId });
  await d.act(sk, 'deliver', { targetId: pickupId, received: 30, handoff: code });
  // Delivered: both sides can be archived and the receipt stays.
  await d.act(d.key, 'archive-record', { kind: 'stock', targetId: lot.stockId, reason: 'Fully distributed' });
  const view = await d.act(d.key, 'archive-record', { kind: 'request', targetId: lot.requestId });
  const [pickup] = view.pickups;
  assert.deepEqual([pickup.status, pickup.received, pickup.quantity], ['delivered', 30, 30]);
  assert.equal(view.requests[0].delivered, 30, 'delivered history still counts');
  assert.equal(view.stock[0].archived && view.requests[0].archived, true);
  assert.equal(view.stock[0].archiveReason, 'Fully distributed');
  assert.equal(d.state().pickups[0].status, 'delivered');
  assert.equal((await d.send(d.key, 'archive-record', { kind: 'stock', targetId: lot.stockId })).status, 409, 'already archived');
  assert.equal((await d.send(d.key, 'edit-stock', { targetId: lot.stockId, quantity: 40, planVersion: d.state().version })).status, 409);
  // Archived entries are not offered to anyone.
  const second = await d.stock('South', 20);
  assert.equal((await d.read(d.key)).workspace.matches.length, 1);
  await d.act(d.key, 'archive-record', { kind: 'stock', targetId: second.stockId });
  const planned = (await d.read(d.key)).workspace;
  assert.equal(planned.matches.length, 0);
  assert.equal(planned.stock.find((s) => s.id === second.stockId).available, 0);
  assert.equal(planned.requests.find((r) => r.id === second.requestId).planned, 0);
  const late = await d.send(v.token, 'claim', { stockId: second.stockId, requestId: second.requestId, quantity: 20, capacity: 60, pickupBy: future(60), volunteer: 'Ana' });
  assert.equal(late.status, 409);
  // Restoring puts it back.
  await d.act(d.key, 'restore-record', { kind: 'stock', targetId: second.stockId });
  assert.equal((await d.read(d.key)).workspace.matches.length, 1);
  assert.equal((await d.send(d.key, 'restore-record', { kind: 'stock', targetId: second.stockId })).status, 409, 'not archived');
  assert.equal((await d.send(d.key, 'pledge', { stockId: lot.stockId, quantity: 3, planVersion: d.state().version })).status, 409, 'no pledges to an archived point');
});

test('archiving frees active capacity, restoring respects it, and pending pledges or incidents block', async () => {
  const d = await drive();
  await bulk(d, 'stock', Array.from({ length: 60 }, (_, n) => stockRow(n)));
  const overflow = await d.send(d.key, 'add-stock', { id: randomUUID(), name: 'Extra', area: 'Extra', item: 'Blankets', quantity: 1, inspected: true });
  assert.equal(overflow.status, 409);
  const first = d.state().stock[0].id;
  await d.act(d.key, 'archive-record', { kind: 'stock', targetId: first });
  await d.act(d.key, 'add-stock', { id: randomUUID(), name: 'Extra', area: 'Extra', item: 'Blankets', quantity: 1, inspected: true });
  assert.equal((await d.send(d.key, 'restore-record', { kind: 'stock', targetId: first })).status, 409, 'active limit applies to restores');
  const pledged = d.state().stock[2].id;
  await d.act(d.key, 'pledge', { stockId: pledged, quantity: 5 });
  const r = await d.send(d.key, 'archive-record', { kind: 'stock', targetId: pledged });
  assert.equal(r.status, 409);
  assert.match(r.error, /pending pledge/);
});

test('the catalog adds categories and sizes, imports use them, and in-use ones cannot be removed', async () => {
  const d = await drive();
  const view = await d.act(d.key, 'set-catalog', { action: 'add-item', name: 'Thermal socks', sized: true });
  await d.act(d.key, 'set-catalog', { action: 'add-item', name: 'Hot-water bottles', sized: false });
  await d.act(d.key, 'set-catalog', { action: 'add-size', name: 'Kids 6-8y' });
  assert.deepEqual(view.catalog.sized, ['Jackets', 'Thermal socks']);
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'add-item', name: 'blankets' })).status, 409);
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'add-item', name: '=cmd' })).status, 400);
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'add-size', name: 'adult m' })).status, 409);
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'remove-item', name: 'Blankets' })).status, 404, 'built-ins stay');
  const before = (await d.read(d.key)).workspace.catalog.items.length;
  assert.equal(before, 6);
  const imported = await bulk(d, 'stock', [stockRow(1, { item: 'thermal socks', size: 'kids 6-8y' }), stockRow(2, { item: 'Hot-water bottles' })]);
  assert.deepEqual(imported.stock.map((s) => [s.item, s.size]).sort(), [['Hot-water bottles', undefined], ['Thermal socks', 'Kids 6-8y']]);
  const needSize = await d.send(d.key, 'add-stock', { id: randomUUID(), name: 'N', area: 'N', item: 'Thermal socks', quantity: 3, inspected: true });
  assert.equal(needSize.status, 400, 'sized custom items need a size');
  await d.act(d.key, 'add-request', { id: randomUUID(), name: 'S', area: 'S', item: 'Thermal socks', size: 'Adult L', quantity: 3, priority: 'Normal' });
  assert.equal((await d.send(d.key, 'add-request', { id: randomUUID(), name: 'S', area: 'S', item: 'Hats', quantity: 3, priority: 'Normal' })).status, 400);
  const inUse = await d.send(d.key, 'set-catalog', { action: 'remove-item', name: 'Thermal socks' });
  assert.equal(inUse.status, 409);
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'remove-size', name: 'Kids 6-8y' })).status, 409);
  await d.act(d.key, 'archive-record', { kind: 'stock', targetId: d.state().stock.find((s) => s.size === 'Kids 6-8y').id });
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'remove-size', name: 'Kids 6-8y' })).status, 409, 'archived entries still use it');
  await d.act(d.key, 'set-catalog', { action: 'add-size', name: 'Spare' });
  await d.act(d.key, 'set-catalog', { action: 'remove-size', name: 'Spare' });
  for (let n = 0; n < 6; n++) await d.act(d.key, 'set-catalog', { action: 'add-item', name: 'Extra ' + n });
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'add-item', name: 'One more' })).status, 409, 'category limit');
  for (let n = 0; n < 11; n++) await d.act(d.key, 'set-catalog', { action: 'add-size', name: 'S' + n });
  assert.equal((await d.send(d.key, 'set-catalog', { action: 'add-size', name: 'S99' })).status, 409, 'size limit');
  const renamed = await d.act(d.key, 'rename-workspace', { title: 'Delhi winter drive' });
  assert.equal(renamed.title, 'Delhi winter drive');
});

test('custom categories match and plan like built-in ones', async () => {
  const d = await drive();
  await d.act(d.key, 'set-catalog', { action: 'add-item', name: 'Thermal socks', sized: true });
  const stockId = randomUUID(), a = randomUUID(), b = randomUUID();
  await d.act(d.key, 'add-stock', { id: stockId, name: 'N', area: 'N', item: 'Thermal socks', size: 'Adult M', quantity: 20, inspected: true });
  await d.act(d.key, 'add-request', { id: a, name: 'A', area: 'N', item: 'Thermal socks', size: 'Adult M', quantity: 12, priority: 'High', neededBy: future(300) });
  await d.act(d.key, 'add-request', { id: b, name: 'B', area: 'N', item: 'Thermal socks', size: 'Child S', quantity: 12, priority: 'High', neededBy: future(300) });
  const matches = (await d.read(d.key)).workspace.matches;
  assert.deepEqual(matches.map((m) => [m.requestId, m.quantity]), [[a, 12]], 'only the matching size is planned');
});

test('header mapping accepts common spreadsheet names and reports what is missing or ignored', () => {
  const mapped = mapHeaders('stock', ['Collection point', 'LOCALITY', 'Item ', 'Qty', 'Inspected (yes/no)', 'Notes']);
  assert.deepEqual(mapped.columns.map((c) => c.key), ['name', 'area', 'item', 'quantity', 'inspected']);
  assert.deepEqual(mapped.ignored, ['Notes']);
  assert.deepEqual(mapped.missing, []);
  assert.deepEqual(mapHeaders('requests', ['Shelter', 'Item']).missing, ['Locality', 'Quantity']);
  assert.deepEqual(mapHeaders('requests', ['Shelter', 'Needed by (IST, YYYY-MM-DD HH:mm)', 'Priority (Urgent/High/Normal)']).columns.map((c) => c.key), ['name', 'neededBy', 'priority']);
});

import { parseCsv, toCsv, tableToRows, templateTable } from '../src/importFile.mjs';

test('CSV files are read the way spreadsheets write them', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n\r\nlast,'), [['a', 'b'], ['x, y', 'say "hi"'], [''], ['last', '']]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => parseCsv('a,b\n"open,1'), /never ends/);
  assert.equal(toCsv([['=SUM(A1)', 'a,b', '-5', '@x']]), "'=SUM(A1),\"a,b\",-5,'@x\r\n");
});

test('a spreadsheet maps onto rows, keeps line numbers across blank lines and reports missing columns', () => {
  const table = [['', ''], ['Collection point', 'Locality', 'Item', 'Qty', 'Extra'], ['A', 'B', 'Blankets', '5', 'x'], ['', '', '', '', ''], ['C', 'D', 'Jackets', '6', '']];
  const { rows, ignored, error } = tableToRows('stock', table);
  assert.equal(error, null);
  assert.deepEqual(ignored, ['Extra']);
  assert.deepEqual(rows.map((r) => [r._row, r.name, r.quantity]), [[3, 'A', '5'], [5, 'C', '6']]);
  assert.match(tableToRows('stock', [['Collection point', 'Item']]).error, /missing these columns: Locality, Quantity/);
  assert.match(tableToRows('stock', [[], []]).error, /empty/);
  assert.match(tableToRows('stock', [['Collection point', 'Locality', 'Item', 'Quantity']]).error, /no data rows/);
  const dates = tableToRows('requests', [['Shelter', 'Locality', 'Item', 'Quantity', 'Needed by'], ['S', 'L', 'Blankets', 4, new Date(Date.UTC(2099, 0, 5, 7, 5))]]);
  assert.equal(dates.rows[0].neededBy, '2099-01-05 07:05');
});

test('the downloadable templates and samples pass their own validation', async () => {
  const d = await drive();
  for (const kind of ['stock', 'requests']) {
    const { rows, error } = tableToRows(kind, templateTable(kind, { sample: true }));
    assert.equal(error, null);
    const plan = previewImport(d.state(), kind === 'requests' ? 'requests' : 'stock', rows, {}, new Date().toISOString());
    assert.deepEqual([plan.errors, plan.duplicates, plan.ok], [0, 0, rows.length], kind);
    const blank = tableToRows(kind, templateTable(kind));
    assert.equal(blank.rows.length, 1, 'the template carries one example row');
  }
  // Line numbers in errors follow the spreadsheet, not the position in the payload.
  const rows = tableToRows('stock', [['Collection point', 'Locality', 'Item', 'Quantity'], ['A', 'B', 'Blankets', '5'], ['', '', '', ''], ['C', 'D', 'Hats', '6']]).rows;
  const failure = await d.send(d.key, 'import-records', { kind: 'stock', rows });
  assert.match(failure.error, /Row 4:/);
});

test('repeated source row numbers cannot give two distinct lots the same id', async () => {
  const d = await drive();
  await bulk(d, 'stock', [stockRow(1, { _row: 2 }), stockRow(2, { _row: 2 })], {}, 409);
  assert.equal(d.state().stock.length, 0);
});
