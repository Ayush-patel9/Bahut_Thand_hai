import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from './api.mjs';
import { applyCommand, initialWorkspace, workspaceView, unaccountedOf } from './domain.mjs';

const future = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

// A private drive on an in-memory store. `gate` lets a test hold reads so two callers share one stale snapshot.
async function drive() {
  let state;
  let hold = null;
  const extra = new Map();
  const store = {
    mode: 'test',
    get: async (id) => {
      if (/^(loc|note):/.test(id)) return structuredClone(extra.get(id));
      const copy = structuredClone(state);
      if (hold) await hold();
      return copy;
    },
    remove: async (id) => { extra.delete(id); },
    put: async (id, data, version) => {
      if (/^(loc|note):/.test(id)) {
        if (extra.get(id)?.version !== version) return false;
        extra.set(id, structuredClone(data));
        return true;
      }
      if (state?.version !== version) return false;
      state = structuredClone(data);
      return true;
    },
  };
  const call = async (path, body, key) => {
    const response = await api({ method: body ? 'POST' : 'GET', path, body: JSON.stringify(body), authorization: 'Bearer ' + key }, store);
    return { status: response.statusCode, ...JSON.parse(response.body) };
  };
  const { id, key } = await call('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const read = (token = key) => call(path, null, token);
  const send = (token, type, fields = {}, id = randomUUID()) => call(path + '/actions', { id, type, planVersion: state.version, ...fields }, token);
  const act = async (token, type, fields = {}, expected = 200) => {
    const result = await send(token, type, fields);
    assert.equal(result.status, expected, `${type}: ${JSON.stringify(result.error)}`);
    return result.workspace;
  };
  const invite = async (role, scope) => {
    const token = randomUUID();
    await act(key, 'invite', { key: token, inviteRole: role, scope });
    return token;
  };
  const stockId = randomUUID();
  const requestId = randomUUID();
  const otherRequestId = randomUUID();
  const row = { area: 'North', item: 'Blankets' };
  await act(key, 'add-stock', { ...row, id: stockId, name: 'Depot', quantity: 40, inspected: true });
  await act(key, 'add-request', { ...row, id: requestId, name: 'Shelter A', quantity: 10, priority: 'High', neededBy: future(240) });
  await act(key, 'add-request', { ...row, id: otherRequestId, name: 'Shelter B', quantity: 10, priority: 'High', neededBy: future(240) });
  const shelter = await invite('shelter', requestId);
  const otherShelter = await invite('shelter', otherRequestId);
  const volunteer = await invite('volunteer');
  const otherVolunteer = await invite('volunteer');

  // One short delivery: ten blankets collected, `received` accepted by Shelter A.
  async function shortDelivery(received = 6, quantity = 10) {
    const claimed = await act(volunteer, 'claim', { stockId, requestId, quantity, capacity: quantity, pickupBy: future(30), volunteer: 'Asha' });
    const pickupId = claimed.pickups[0].id;
    await act(volunteer, 'collect', { targetId: pickupId });
    const handoff = (await read(volunteer)).workspace.pickups.find((p) => p.id === pickupId).handoff;
    await act(shelter, 'deliver', { targetId: pickupId, received, handoff });
    return pickupId;
  }
  const view = async (token = key) => (await read(token)).workspace;
  const pickup = async (pickupId) => (await view()).pickups.find((p) => p.id === pickupId);
  return { key, store, call, path, read, send, act, shelter, otherShelter, volunteer, otherVolunteer, stockId, requestId,
    shortDelivery, view, pickup, state: () => state, hold: (fn) => { hold = fn; } };
}

// Every unit of a recorded pickup is exactly one of received, returned, written off or still unaccounted for.
function assertAccounted(workspace) {
  for (const p of workspace.pickups) {
    if (!['delivered', 'return_due', 'returned_to_source'].includes(p.status)) continue;
    const received = p.status === 'delivered' ? p.received ?? p.quantity : 0;
    assert.equal(received + (p.returned ?? 0) + (p.writtenOff ?? 0) + p.unaccounted, p.quantity, 'pickup ' + p.id);
    assert.ok(p.disputed <= p.unaccounted, 'open reports exceed unaccounted units on ' + p.id);
  }
  for (const s of workspace.stock) {
    const used = workspace.pickups.filter((p) => p.stockId === s.id && p.status !== 'released').reduce((n, p) => n + p.quantity - (p.returned ?? 0), 0);
    assert.equal(s.available, s.quantity - used);
  }
}

test('a coordinator corrects a receipt, the original stays and the ledger recalculates', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  const before = await d.view();
  const request = (w) => w.requests.find((r) => r.id === d.requestId);
  const stock = (w) => w.stock.find((s) => s.id === d.stockId);
  assert.equal(request(before).remaining, 4);

  const fields = { targetId: pickupId, received: 9, condition: 'Usable', reason: 'Shelter recounted the bundle', expectedRevision: 0 };
  await d.act(d.shelter, 'correct-receipt', fields, 403);
  await d.act(d.volunteer, 'correct-receipt', fields, 403);
  await d.act(d.key, 'correct-receipt', { ...fields, reason: '  ' }, 400);
  await d.act(d.key, 'correct-receipt', { ...fields, reason: 'x' }, 400);
  await d.act(d.key, 'correct-receipt', { ...fields, received: 11 }, 400);
  await d.act(d.key, 'correct-receipt', { ...fields, received: 6, condition: 'Usable' }, 400);
  await d.act(d.key, 'correct-receipt', { ...fields, expectedRevision: undefined }, 400);
  await d.act(d.key, 'correct-receipt', { ...fields, expectedRevision: 3 }, 409);
  assert.equal((await d.view()).version, before.version);

  const id = randomUUID();
  const first = await d.send(d.key, 'correct-receipt', fields, id);
  assert.equal(first.status, 200);
  const corrected = first.workspace;
  const row = corrected.pickups.find((p) => p.id === pickupId);
  assert.equal(row.received, 9);
  assert.equal(row.receipt.accepted, 6, 'original receipt is untouched');
  assert.equal(row.receipt.rejected, 4);
  assert.equal(row.receiptRevision, 1);
  assert.deepEqual(row.receiptHistory.map(({ reason, before, after, role }) => ({ reason, before, after, role })),
    [{ reason: 'Shelter recounted the bundle', role: 'coordinator',
      before: { received: 6, condition: 'Usable' }, after: { received: 9, condition: 'Usable' } }]);
  assert.ok(row.receiptHistory[0].at && row.receiptHistory[0].actor);
  assert.equal(row.unaccounted, 1);
  assert.equal(request(corrected).remaining, 1);
  assert.equal(request(corrected).delivered, 9);
  assert.equal(stock(corrected).available, stock(before).available, 'a correction never moves stock');
  assert.equal(row.updatedAt, before.pickups.find((p) => p.id === pickupId).updatedAt, 'delivery time is not rewritten');
  assertAccounted(corrected);

  const retried = await d.send(d.key, 'correct-receipt', fields, id);
  assert.equal(retried.status, 200);
  assert.equal(retried.workspace.version, corrected.version, 'a retried correction changes nothing');
  assert.equal(retried.workspace.pickups.find((p) => p.id === pickupId).receiptHistory.length, 1);

  // Lowering the count turns units back into items still to account for.
  const lowered = await d.act(d.key, 'correct-receipt', { ...fields, received: 3, reason: 'Two bundles were damaged', expectedRevision: 1, condition: 'Damaged' });
  const again = lowered.pickups.find((p) => p.id === pickupId);
  assert.equal(again.unaccounted, 7);
  assert.equal(again.receiptCondition, 'Damaged');
  assert.equal(again.receiptHistory.length, 2);
  assert.equal(request(lowered).remaining, 7);
  assertAccounted(lowered);
});

test('two corrections of the same receipt cannot both win', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  d.hold(async () => {
    arrived += 1;
    if (arrived === 2) release();
    if (arrived <= 2) await gate;
  });
  const results = await Promise.all([7, 8].map((received) => d.send(d.key, 'correct-receipt',
    { targetId: pickupId, received, reason: 'Recount', expectedRevision: 0 })));
  d.hold(null);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const row = await d.pickup(pickupId);
  assert.equal(row.receiptHistory.length, 1);
  assert.equal(row.received, row.receiptHistory[0].after.received);
  assertAccounted(await d.view());
});

test('a correction cannot exceed the request or double count returned, written-off or reported items', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(4);
  const report = await d.act(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 3, note: 'Bundle left in the van' });
  const reportId = report.incidents[0].id;
  const correction = { targetId: pickupId, received: 8, reason: 'Recount', expectedRevision: 0 };
  // 4 received + 3 reported leaves only 3 units that could still be received.
  await d.act(d.key, 'correct-receipt', correction, 409);
  await d.act(d.key, 'correct-receipt', { ...correction, received: 7 });
  const settled = await d.act(d.key, 'resolve-incident', { targetId: reportId, expectedStatus: 'reported', writtenOff: 3, note: 'Confirmed destroyed' });
  const row = settled.pickups.find((p) => p.id === pickupId);
  assert.deepEqual([row.received, row.writtenOff, row.unaccounted, row.disputed], [7, 3, 0, 0]);
  // A written-off unit can no longer be claimed back by a later correction.
  await d.act(d.key, 'correct-receipt', { ...correction, received: 8, expectedRevision: 1 }, 409);
  assertAccounted(settled);
});

test('incident reports are scoped to the right people and cannot over-claim units', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  const base = { targetId: pickupId, kind: 'lost', quantity: 2, note: 'Two blankets fell off the van' };
  await d.act(d.otherShelter, 'report-incident', base, 403);
  await d.act(d.otherVolunteer, 'report-incident', base, 403);
  await d.act(d.key, 'report-incident', { ...base, kind: 'stolen' }, 400);
  await d.act(d.key, 'report-incident', { ...base, quantity: 0 }, 400);
  await d.act(d.key, 'report-incident', { ...base, note: '' }, 400);
  await d.act(d.key, 'report-incident', { ...base, quantity: 5 }, 409);

  const id = randomUUID();
  const first = await d.send(d.shelter, 'report-incident', base, id);
  assert.equal(first.status, 200);
  const retry = await d.send(d.shelter, 'report-incident', base, id);
  assert.equal(retry.workspace.version, first.workspace.version);
  assert.equal(retry.workspace.incidents.length, 1, 'a retried report creates one record');
  const reported = first.workspace.incidents[0];
  assert.deepEqual([reported.status, reported.kind, reported.quantity, reported.reportedBy.role], ['reported', 'lost', 2, 'shelter']);
  assert.equal(first.workspace.pickups.find((p) => p.id === pickupId).disputed, 2);

  await d.act(d.volunteer, 'report-incident', { ...base, kind: 'damaged', quantity: 3 }, 409);
  await d.act(d.volunteer, 'report-incident', { ...base, kind: 'damaged', quantity: 2 });
  await d.act(d.key, 'report-incident', { ...base, quantity: 1 }, 409);

  const stillOpen = await d.view();
  assert.equal(stillOpen.incidents.length, 2);
  assert.equal(stillOpen.pickups.find((p) => p.id === pickupId).disputed, 4);
  // Role-scoped reads: other drives' roles and unrelated members see nothing.
  assert.equal((await d.view(d.otherShelter)).incidents.length, 0);
  assert.equal((await d.view(d.otherVolunteer)).incidents.length, 0);
  assert.equal((await d.view(d.shelter)).incidents.length, 2);
  assert.equal((await d.view(d.volunteer)).incidents.length, 2);
  assert.equal((await d.read('not-a-member')).status, 403);
  const stranger = await drive();
  assert.equal((await d.call(d.path, null, stranger.key)).status, 403, 'another drive’s coordinator is rejected');
  assert.equal((await stranger.view()).incidents.length, 0);
  assertAccounted(stillOpen);

  // Direct returns cannot take units that a report is already asking about.
  await d.act(d.key, 'return-items', { targetId: pickupId, totalReturned: 1 }, 409);
});

test('only a coordinator moves a report through investigation and resolution, once', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  const opened = await d.act(d.shelter, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 4, note: 'Driver says 10 were handed over' });
  const incidentId = opened.incidents[0].id;
  const stockBefore = opened.stock.find((s) => s.id === d.stockId).available;
  const requestBefore = opened.requests.find((r) => r.id === d.requestId).remaining;

  await d.act(d.shelter, 'update-incident', { targetId: incidentId, expectedStatus: 'reported', status: 'investigating' }, 403);
  await d.act(d.volunteer, 'resolve-incident', { targetId: incidentId, expectedStatus: 'reported' }, 403);
  await d.act(d.key, 'update-incident', { targetId: incidentId, expectedStatus: 'investigating', status: 'investigating' }, 409);
  const investigating = await d.act(d.key, 'update-incident', { targetId: incidentId, expectedStatus: 'reported', status: 'investigating', note: 'Calling the driver' });
  assert.equal(investigating.incidents[0].status, 'investigating');
  assert.equal(investigating.incidents[0].events.length, 2);
  await d.act(d.key, 'update-incident', { targetId: incidentId, expectedStatus: 'reported', status: 'investigating' }, 409);

  const resolution = { targetId: incidentId, expectedStatus: 'investigating', note: 'Driver and shelter agreed' };
  await d.act(d.key, 'resolve-incident', { ...resolution, returned: 1, writtenOff: 1, received: 0, stillMissing: 1 }, 400);
  await d.act(d.key, 'resolve-incident', { ...resolution, returned: 2, writtenOff: 1, received: 0, stillMissing: 1 }, 400);
  await d.act(d.key, 'resolve-incident', { ...resolution, returned: 2, writtenOff: 1, stillMissing: 1, physicallyReturned: true, note: '' }, 400);
  await d.act(d.key, 'resolve-incident', { ...resolution, returned: 0, received: 1, writtenOff: 3, stillMissing: 0 }, 400);
  assert.equal((await d.view()).incidents[0].status, 'investigating');

  const result = { ...resolution, returned: 2, writtenOff: 1, received: 0, stillMissing: 1, physicallyReturned: true };
  const resolved = await d.act(d.key, 'resolve-incident', result);
  const incident = resolved.incidents[0];
  assert.equal(incident.status, 'resolved');
  assert.deepEqual([incident.resolution.returned, incident.resolution.writtenOff, incident.resolution.stillMissing], [2, 1, 1]);
  assert.deepEqual([incident.resolution.impact.stock.before, incident.resolution.impact.stock.after], [stockBefore, stockBefore + 2]);
  assert.deepEqual([incident.resolution.impact.request.before, incident.resolution.impact.request.after], [requestBefore, requestBefore]);
  assert.equal(incident.events.map((e) => e.type).join(), 'reported,investigating,resolved');
  const row = resolved.pickups.find((p) => p.id === pickupId);
  assert.deepEqual([row.returned, row.writtenOff, row.unaccounted, row.disputed], [2, 1, 1, 0]);
  const lot = resolved.stock.find((s) => s.id === d.stockId);
  assert.equal(lot.available, stockBefore + 2, 'only physically returned items rejoin available stock');
  assert.equal(lot.writtenOff, 1);
  assert.equal(lot.unaccounted, 1, 'missing items stay accounted for separately');
  assert.equal(resolved.requests.find((r) => r.id === d.requestId).remaining, requestBefore, 'written-off and missing units keep the shelter’s need open');
  assertAccounted(resolved);

  const again = await d.send(d.key, 'resolve-incident', result);
  assert.equal(again.status, 409, 'a second resolution with a new action ID is a conflict');
  assert.equal((await d.view()).version, resolved.version);

  // The leftover unit can be reported again and then returned.
  const later = await d.act(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 1, note: 'Still not found' });
  assert.equal(later.incidents.length, 2);
  assertAccounted(later);
});

test('two coordinators resolving the same report cannot both apply it', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  const opened = await d.act(d.key, 'report-incident', { targetId: pickupId, kind: 'rejected', quantity: 4, note: 'Wrong size bundle' });
  const incidentId = opened.incidents[0].id;
  const stockBefore = opened.stock.find((s) => s.id === d.stockId).available;
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  d.hold(async () => {
    arrived += 1;
    if (arrived === 2) release();
    if (arrived <= 2) await gate;
  });
  const results = await Promise.all([
    d.send(d.key, 'resolve-incident', { targetId: incidentId, expectedStatus: 'reported', returned: 4, physicallyReturned: true, note: 'Driver brought them back' }),
    d.send(d.key, 'resolve-incident', { targetId: incidentId, expectedStatus: 'reported', writtenOff: 4, note: 'Discarded at the shelter' }),
  ]);
  d.hold(null);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const final = await d.view();
  const row = final.pickups.find((p) => p.id === pickupId);
  assert.equal(row.returned + (row.writtenOff ?? 0), 4, 'the four units were settled exactly once');
  assert.equal(final.stock.find((s) => s.id === d.stockId).available, stockBefore + row.returned);
  assertAccounted(final);
});

test('a disputed partial delivery can be confirmed by the shelter without exceeding its request', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(7);
  const opened = await d.act(d.volunteer, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 3, note: 'I handed over all ten' });
  const incidentId = opened.incidents[0].id;
  const resolve = { targetId: incidentId, expectedStatus: 'reported', returned: 0, received: 3, writtenOff: 0, stillMissing: 0, note: 'Shelter found the rest' };
  await d.act(d.key, 'resolve-incident', resolve, 400);
  await d.act(d.key, 'resolve-incident', { ...resolve, shelterConfirmed: true });
  const final = await d.view();
  const row = final.pickups.find((p) => p.id === pickupId);
  assert.equal(row.received, 10);
  assert.equal(row.receiptHistory[0].kind, 'incident');
  assert.equal(row.receiptHistory[0].incidentId, incidentId);
  assert.equal(row.receipt.accepted, 7, 'the original receipt is still visible');
  assert.equal(final.requests.find((r) => r.id === d.requestId).remaining, 0);
  assert.equal(final.requests.find((r) => r.id === d.requestId).delivered, 10);
  assertAccounted(final);

  // Reduce the request after a second short delivery, then try to over-credit it.
  const second = await drive();
  const secondPickup = await second.shortDelivery(5);
  const report = await second.act(second.key, 'report-incident', { targetId: secondPickup, kind: 'missing', quantity: 5, note: 'Not counted' });
  await second.act(second.key, 'edit-request', { targetId: second.requestId, quantity: 6, priority: 'High' });
  await second.act(second.key, 'resolve-incident', { targetId: report.incidents[0].id, expectedStatus: 'reported', received: 5, shelterConfirmed: true, note: 'Found' }, 409);
  assertAccounted(await second.view());
});

test('write-offs and returns on a return leg close it without adding written-off units to stock', () => {
  const now = '2026-01-01T15:00:00.000Z';
  let state = initialWorkspace('empty', now);
  const apply = (type, fields, role = 'coordinator') => {
    state = applyCommand(state, { id: randomUUID(), type, planVersion: state.version, role, actor: 'coord', ...fields }, now);
  };
  apply('add-stock', { id: 'lot', name: 'Depot', area: 'North', item: 'Blankets', quantity: 20, inspected: true });
  apply('add-request', { id: 'need', name: 'Shelter', area: 'North', item: 'Blankets', quantity: 20, priority: 'High' });
  state.pickups.push({ id: 'leg', stockId: 'lot', requestId: 'need', quantity: 8, status: 'return_due', returned: 0, volunteer: 'Asha', updatedAt: now });
  const available = () => workspaceView(state, 'test', now).stock[0].available;
  assert.equal(available(), 12);
  apply('report-incident', { targetId: 'leg', kind: 'lost', quantity: 3, note: 'Dropped on the way back' });
  assert.throws(() => applyCommand(state, { id: randomUUID(), type: 'return-items', targetId: 'leg', totalReturned: 6 }, now), /409|open incident|too high/i);
  apply('resolve-incident', { targetId: state.incidents[0].id, expectedStatus: 'reported', writtenOff: 3, note: 'Confirmed lost' });
  assert.equal(available(), 12, 'lost items do not return to stock');
  assert.equal(unaccountedOf(state.pickups[0]), 5);
  apply('return-items', { targetId: 'leg', totalReturned: 5 });
  assert.equal(state.pickups[0].status, 'returned_to_source');
  assert.equal(available(), 17);
  assert.equal(workspaceView(state, 'test', now).stock[0].writtenOff, 3);
});

test('random command sequences keep every unit accounted for exactly once', () => {
  let seed = 20260101;
  const random = (n) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed % n; };
  const now = '2026-01-01T15:00:00.000Z';
  for (let round = 0; round < 40; round++) {
    let state = initialWorkspace('empty', now);
    const apply = (type, fields) => {
      try {
        state = applyCommand(state, { id: randomUUID(), type, planVersion: state.version, role: 'coordinator', actor: 'c', ...fields }, now);
      } catch (error) {
        assert.ok(error.status >= 400 && error.status < 500, error.message);
      }
    };
    const total = 6 + random(10);
    apply('add-stock', { id: 'lot', name: 'Depot', area: 'North', item: 'Blankets', quantity: 40, inspected: true });
    apply('add-request', { id: 'need', name: 'Shelter', area: 'North', item: 'Blankets', quantity: 40, priority: 'High' });
    state.pickups.push({ id: 'p', stockId: 'lot', requestId: 'need', quantity: total, status: 'in_transit', volunteer: 'A', updatedAt: now, eta: now });
    apply('deliver', { targetId: 'p', received: random(total + 1), condition: 'Usable' });
    for (let step = 0; step < 14; step++) {
      const view = workspaceView(state, 'test', now);
      const p = view.pickups[0];
      const open = state.incidents.filter((i) => i.status !== 'resolved');
      switch (random(6)) {
        case 0: apply('correct-receipt', { targetId: 'p', received: random(total + 1), reason: 'recount', expectedRevision: p.receiptRevision }); break;
        case 1: apply('report-incident', { targetId: 'p', kind: ['lost', 'damaged', 'rejected', 'missing'][random(4)], quantity: 1 + random(4), note: 'report' }); break;
        case 2: if (open.length) apply('update-incident', { targetId: open[0].id, expectedStatus: open[0].status, status: 'investigating' }); break;
        case 3: if (open.length) {
          const incident = open[random(open.length)];
          const returned = random(incident.quantity + 1);
          const writtenOff = random(incident.quantity - returned + 1);
          const received = random(incident.quantity - returned - writtenOff + 1);
          apply('resolve-incident', { targetId: incident.id, expectedStatus: incident.status, returned, writtenOff, received,
            stillMissing: incident.quantity - returned - writtenOff - received, physicallyReturned: true, shelterConfirmed: true, note: 'settled' });
        } break;
        case 4: apply('return-items', { targetId: 'p', totalReturned: 1 + random(total) }); break;
        default: apply('correct-receipt', { targetId: 'p', condition: ['Usable', 'Damaged'][random(2)], reason: 'inspection', expectedRevision: p.receiptRevision });
      }
      const after = workspaceView(state, 'test', now);
      assertAccounted(after);
      const request = after.requests[0];
      assert.equal(request.delivered + request.reserved + request.remaining, request.quantity);
      assert.ok(after.stock[0].available >= 0 && after.stock[0].available <= after.stock[0].quantity);
    }
  }
});

test('archiving resolved reports frees the active cap without changing any balance', async () => {
  const d = await drive();
  const pickupId = await d.shortDelivery(6);
  const opened = await d.act(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 4, note: 'Four blankets not handed over' });
  const incidentId = opened.incidents[0].id;
  const archive = (token, targetId, expected, id) => d.send(token, 'archive-record', { kind: 'incident', targetId }, id)
    .then((result) => { assert.equal(result.status, expected, JSON.stringify(result.error)); return result.workspace; });

  // An open report cannot be archived, and only a coordinator may archive.
  await archive(d.key, incidentId, 409);
  await d.act(d.key, 'resolve-incident', { targetId: incidentId, expectedStatus: 'reported', returned: 2, writtenOff: 1, stillMissing: 1, physicallyReturned: true, note: 'Two found' });
  const before = await d.view();
  for (const token of [d.shelter, d.volunteer]) await archive(token, incidentId, 403);

  // Fill the drive to its active cap with 19 more resolved reports, written straight into storage.
  const template = before.incidents[0];
  const filler = (n) => Array.from({ length: n }, () => ({ ...structuredClone(template), id: randomUUID() }));
  d.state().incidents.push(...filler(19));
  const full = await d.send(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 1, note: 'Still not found' });
  assert.equal(full.status, 409);
  assert.match(full.error, /20 active incident reports/);

  // Archiving is idempotent on retry, keeps the record and its resolution, and leaves every balance alone.
  const actionId = randomUUID();
  const archived = await archive(d.key, incidentId, 200, actionId);
  const replay = await d.send(d.key, 'archive-record', { kind: 'incident', targetId: incidentId }, actionId);
  assert.equal(replay.status, 200);
  assert.equal(replay.workspace.version, archived.version, 'a retried archive does not apply twice');
  await archive(d.key, incidentId, 409);
  const kept = archived.incidents.find((entry) => entry.id === incidentId);
  assert.ok(kept.archivedAt);
  assert.deepEqual(kept.resolution, template.resolution);
  assert.deepEqual(archived.stock, before.stock);
  assert.deepEqual(archived.requests.map((r) => r.remaining), before.requests.map((r) => r.remaining));
  assert.deepEqual(archived.pickups.find((p) => p.id === pickupId), before.pickups.find((p) => p.id === pickupId));
  assertAccounted(archived);

  // The freed slot takes a new report. Restoring the archived one would exceed the cap, so it is refused.
  const refiled = await d.act(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 1, note: 'Still not found' });
  assert.equal(refiled.incidents.filter((entry) => !entry.archivedAt).length, 20);
  assertAccounted(refiled);
  const restore = await d.send(d.key, 'restore-record', { kind: 'incident', targetId: incidentId });
  assert.equal(restore.status, 409);
  assert.match(restore.error, /20 active incident reports/);

  // A shelter still sees its own archived report.
  assert.ok((await d.view(d.shelter)).incidents.some((entry) => entry.id === incidentId && entry.archivedAt));

  // Archived reports count toward the total ceiling of 40, even when active slots are free.
  for (const entry of d.state().incidents) if (entry.status === 'resolved') entry.archivedAt ??= entry.resolution.at;
  d.state().incidents.push(...filler(40 - d.state().incidents.length).map((entry) => ({ ...entry, archivedAt: entry.resolution.at })));
  assert.equal(d.state().incidents.filter((entry) => !entry.archivedAt).length, 1);
  const capped = await d.send(d.key, 'report-incident', { targetId: pickupId, kind: 'missing', quantity: 1, note: 'Another' });
  assert.equal(capped.status, 409);
  assert.match(capped.error, /limit of 40 incident reports/);
});
