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
    const origin = 'http://localhost:8787';
    const response = await api({ method, path, body: body && JSON.stringify(body), authorization: key && 'Bearer ' + key, origin, expected: origin }, store);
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

const shelterFields = { name: 'Yamuna Night Shelter', area: 'Kashmere Gate', capacity: 80, hours: 'Daily 18:00–08:00', verified: true, mapPoint: [28.66, 77.23] };

test('passkey sign-in requires a challenge ID issued by the service', async () => {
  const d = await drive();
  const path = d.path + '/passkey';
  const options = await d.call(path, { mode: 'login' });
  assert.equal(options.status, 200);
  assert.match(options.nonce, /^[a-f0-9-]{36}$/);
  const denied = await d.call(path, { mode: 'login', nonce: 'invalid-challenge', response: {} });
  assert.equal(denied.status, 409);
  assert.ok(d.items.has('auth:' + d.id + ':' + options.nonce), 'a rejected input does not consume the real challenge');
});

test('coordinators manage the shelter directory, nobody else can', async () => {
  const d = await drive();
  const view = await d.act(d.key, 'add-shelter', shelterFields);
  const [shelter] = view.directory.shelters;
  assert.deepEqual([shelter.name, shelter.capacity, shelter.hours, shelter.verified, shelter.active], ['Yamuna Night Shelter', 80, 'Daily 18:00–08:00', true, true]);
  assert.equal((await d.send(d.key, 'add-shelter', { ...shelterFields, name: ' yamuna night shelter ', area: 'kashmere gate' })).status, 409, 'duplicate name and locality');
  assert.equal((await d.send(d.key, 'add-shelter', { ...shelterFields, name: 'X', area: 'Y', capacity: -1 })).status, 400);
  assert.equal((await d.send(d.key, 'add-shelter', { ...shelterFields, name: 'X', area: 'Y', hours: 'a\nb' })).status, 400);
  assert.equal((await d.send(d.key, 'add-shelter', { ...shelterFields, name: 'X', area: 'Y', mapPoint: [200, 0] })).status, 400);
  await d.act(d.key, 'edit-shelter', { targetId: shelter.id, capacity: 100, verified: false });
  let edited = (await d.read(d.key)).workspace.directory.shelters[0];
  assert.deepEqual([edited.capacity, edited.verified], [100, false]);
  await d.act(d.key, 'set-shelter-active', { targetId: shelter.id, active: false });
  assert.equal((await d.send(d.key, 'set-shelter-active', { targetId: shelter.id, active: false })).status, 409);
  assert.equal((await d.read(d.key)).workspace.directory.shelters[0].active, false);
  await d.act(d.key, 'set-shelter-active', { targetId: shelter.id, active: true });

  const v = await d.volunteer('Ananya');
  const requestId = (await d.stock('North', 10)).requestId;
  const s = randomUUID();
  await d.act(d.key, 'invite', { key: s, inviteRole: 'shelter', scope: requestId });
  for (const token of [v.token, s]) {
    for (const type of ['add-shelter', 'edit-shelter', 'set-shelter-active', 'add-volunteer', 'set-volunteer-active', 'reissue-invite', 'reassign']) {
      assert.equal((await d.send(token, type, { targetId: shelter.id, ...shelterFields })).status, 403, type);
    }
  }
});

test('directories show only what each role may see', async () => {
  const d = await drive();
  await d.act(d.key, 'add-shelter', shelterFields);
  const a = await d.volunteer('Ananya', { phone: '+91 98765 43210' });
  const b = await d.volunteer('Bilal', { phone: '+91 91234 56789' });
  const own = (await d.read(a.token)).workspace;
  assert.deepEqual(Object.keys(own.directory), ['profile']);
  assert.equal(own.directory.profile.phone, '+91 98765 43210', 'a volunteer sees their own number');
  assert.equal(JSON.stringify(own).includes('91234'), false, 'and nobody else’s');
  assert.equal(JSON.stringify(own.directory).includes('Yamuna'), false, 'volunteers do not receive the shelter directory');
  assert.equal(own.shelters, undefined);
  const coordinator = (await d.read(d.key)).workspace.directory;
  assert.equal(coordinator.volunteers.find((x) => x.actor === b.actor).phone, '+91 91234 56789');
  assert.equal(JSON.stringify(coordinator).includes('hash'), false, 'no credential material in the directory');
  // A shelter sees its own record only, and none of the volunteers.
  const row = { requestId: randomUUID() };
  await d.act(d.key, 'add-request', { id: row.requestId, name: 'Yamuna Night Shelter', area: 'Kashmere Gate', item: 'Blankets', quantity: 20, priority: 'Normal' });
  const sk = randomUUID();
  await d.act(d.key, 'invite', { key: sk, inviteRole: 'shelter', scope: row.requestId });
  const shelterView = (await d.read(sk)).workspace;
  assert.deepEqual(Object.keys(shelterView.directory), ['shelter']);
  assert.equal(shelterView.directory.shelter.name, 'Yamuna Night Shelter');
  assert.equal(JSON.stringify(shelterView.directory).includes('Ananya'), false);
  // Other drives and anonymous callers learn nothing.
  const other = await drive();
  assert.equal((await d.call(d.path, null, other.key)).status, 403);
  assert.equal((await d.call(d.path)).status, 403);
  assert.equal((await d.send(other.key, 'edit-volunteer', { targetId: a.actor, name: 'Hijack' })).status, 403);
  assert.equal((await d.read(d.key)).workspace.directory.volunteers.find((x) => x.actor === a.actor).name, 'Ananya');
  const demo = await d.call('/api/workspaces', { mode: 'demo' });
  assert.equal(demo.workspace.directory, undefined);
  assert.equal((await d.call(`/api/workspaces/${demo.id}/actions`, { id: randomUUID(), type: 'add-shelter', planVersion: 1, ...shelterFields })).status, 403);
});

test('volunteers edit only their own profile and profiles limit claims', async () => {
  const d = await drive();
  const a = await d.volunteer('Ananya', { capacity: 20 });
  const b = await d.volunteer('Bilal');
  await d.act(a.token, 'edit-volunteer', { targetId: a.actor, transport: 'Bicycle', capacity: 20, availability: 'unavailable' });
  assert.equal((await d.send(a.token, 'edit-volunteer', { targetId: b.actor, capacity: 1 })).status, 403);
  assert.equal((await d.send(a.token, 'set-volunteer-active', { targetId: a.actor, active: false })).status, 403);
  const row = await d.stock('North', 40);
  assert.equal((await d.send(a.token, 'claim', row)).status, 409, 'unavailable volunteers cannot claim');
  await d.act(a.token, 'edit-volunteer', { targetId: a.actor, availability: 'available' });
  const tooBig = await d.send(a.token, 'claim', { ...row, capacity: 40 });
  assert.equal(tooBig.status, 409);
  assert.match(tooBig.error, /20 items/);
  await d.act(a.token, 'claim', { ...row, quantity: 20, capacity: 20 });
  assert.equal(d.state().pickups.length, 1);
  assert.equal((await d.send(a.token, 'edit-volunteer', { targetId: a.actor, capacity: 0 })).status, 400);
  assert.equal((await d.send(a.token, 'edit-volunteer', { targetId: a.actor, transport: 'Jetpack' })).status, 400);
});

test('deactivating a volunteer keeps the reservation unique until it is reassigned', async () => {
  const d = await drive();
  const a = await d.volunteer('Ananya'), b = await d.volunteer('Bilal'), c = await d.volunteer('Chitra', { capacity: 10 });
  const row = await d.stock('North', 40);
  await d.act(a.token, 'claim', row);
  const pickupId = d.state().pickups[0].id;
  const availableBefore = (await d.read(d.key)).workspace.stock[0].available;

  await d.act(d.key, 'set-volunteer-active', { targetId: a.actor, active: false });
  assert.equal((await d.read(a.token)).status, 403, 'a deactivated volunteer is locked out');
  assert.equal((await d.send(a.token, 'collect', { targetId: pickupId })).status, 403);
  let view = (await d.read(d.key)).workspace;
  assert.equal(view.stock[0].available, availableBefore, 'the items stay reserved');
  assert.equal(view.pickups.length, 1);
  const listed = view.directory.volunteers.find((v) => v.actor === a.actor);
  assert.equal(listed.active, false);
  assert.equal(listed.assignments.length, 1, 'the live assignment is still visible to the coordinator');

  // Rules for the new carrier.
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: a.actor })).status, 409, 'not to the same or a deactivated volunteer');
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: c.actor })).status, 409, 'capacity 10 cannot carry 40');
  await d.act(b.token, 'edit-volunteer', { targetId: b.actor, availability: 'unavailable' });
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: b.actor })).status, 409, 'unavailable');
  await d.act(b.token, 'edit-volunteer', { targetId: b.actor, availability: 'available' });
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: randomUUID() })).status, 409, 'unknown member');
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: b.actor, planVersion: 1 })).status, 409, 'stale plan');
  assert.equal((await d.send(b.token, 'reassign', { targetId: pickupId, toActor: b.actor })).status, 403, 'only coordinators reassign');

  // Two coordinators acting on the same page: exactly one reassignment lands.
  const first = d.send(d.key, 'reassign', { targetId: pickupId, toActor: b.actor, reason: 'Ananya is unwell' });
  const second = d.send(d.key, 'reassign', { targetId: pickupId, toActor: b.actor, planVersion: d.state().version });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);

  view = (await d.read(d.key)).workspace;
  assert.equal(view.pickups.length, 1, 'still one pickup, never a second reservation');
  assert.equal(view.pickups[0].id, pickupId);
  assert.equal(view.pickups[0].owner, b.actor);
  assert.equal(view.pickups[0].volunteer, 'Bilal', 'the displayed name follows the new driver');
  assert.equal(view.stock[0].available, availableBefore);
  assert.equal(d.state().pickups[0].assignments.length, 1);
  assert.deepEqual([d.state().pickups[0].assignments[0].actor, d.state().pickups[0].assignments[0].reason], [a.actor, 'Ananya is unwell']);
  assert.equal(view.directory.volunteers.find((v) => v.actor === a.actor).reassignedAway.length, 1, 'history of prior assignments is kept');
  assert.equal(view.directory.volunteers.find((v) => v.actor === a.actor).assignments.length, 0);
  assert.equal(view.directory.volunteers.find((v) => v.actor === b.actor).assignments.length, 1);

  // The old owner has no rights over it, even after being reactivated. The new one does.
  await d.act(d.key, 'set-volunteer-active', { targetId: a.actor, active: true });
  assert.equal((await d.send(a.token, 'collect', { targetId: pickupId })).status, 403);
  await d.act(b.token, 'collect', { targetId: pickupId });
  const code = (await d.read(b.token)).workspace.pickups[0].handoff;
  assert.ok(code, 'the new driver receives the handoff code');
  assert.equal((await d.read(a.token)).workspace.pickups[0].handoff, undefined, 'the previous driver does not');
  assert.equal((await d.send(d.key, 'reassign', { targetId: pickupId, toActor: a.actor, planVersion: d.state().version })).status, 200, 'an in-transit load can be handed to another driver');
  assert.notEqual((await d.read(a.token)).workspace.pickups[0].handoff, code, 'reassignment rotates the receipt code');
  assert.equal(d.state().pickups[0].assignments.length, 2);
});

test('moving the pickup time on a reassignment moves the arrival estimate and keeps the shelter deadline', async () => {
  const d = await drive();
  const a = await d.volunteer('Ananya'), b = await d.volunteer('Bilal');
  const row = await d.stock('North', 20);
  await d.act(a.token, 'claim', row);
  const before = d.state().pickups[0];
  const travel = Date.parse(before.eta) - Date.parse(before.pickupBy);
  assert.equal(travel, 15 * 60000, 'same locality takes 15 minutes');
  const neededBy = d.state().requests[0].neededBy;

  // Moving pickup so close to the deadline that the drive would arrive late is refused, and nothing changes.
  const late = new Date(Date.parse(neededBy) - 5 * 60000).toISOString();
  const refused = await d.send(d.key, 'reassign', { targetId: before.id, toActor: b.actor, pickupBy: late });
  assert.equal(refused.status, 400);
  assert.match(refused.error, /arrive after/);
  assert.equal(d.state().pickups[0].owner, a.actor);

  const later = new Date(Date.parse(before.pickupBy) + 60 * 60000).toISOString();
  await d.act(d.key, 'reassign', { targetId: before.id, toActor: b.actor, pickupBy: later });
  const after = d.state().pickups[0];
  assert.deepEqual([after.pickupBy, after.expiresAt], [later, later]);
  assert.equal(Date.parse(after.eta) - Date.parse(after.pickupBy), travel, 'the arrival estimate keeps the same travel time');
  assert.ok(after.eta <= neededBy);
});

test('reissuing an invitation retires the old link and passkey', async () => {
  const d = await drive();
  const a = await d.volunteer('Ananya');
  assert.equal((await d.read(a.token)).status, 200);
  d.state().access.find((m) => m.actor === a.actor).credential = { id: 'x' };
  const fresh = randomUUID();
  await d.act(d.key, 'reissue-invite', { targetId: a.actor, key: fresh });
  assert.equal((await d.read(a.token)).status, 403);
  assert.equal((await d.read(fresh)).status, 200);
  assert.equal(d.state().access.find((m) => m.actor === a.actor).credential, undefined);
  assert.equal((await d.send(d.key, 'reissue-invite', { targetId: a.actor, key: 'not-a-uuid' })).status, 400);
  assert.equal((await d.send(d.key, 'reissue-invite', { targetId: randomUUID(), key: randomUUID() })).status, 404);
});

test('requests link to directory shelters and history comes from the real ledger', async () => {
  const d = await drive();
  const view = await d.act(d.key, 'add-shelter', shelterFields);
  const shelterId = view.directory.shelters[0].id;
  const stockId = randomUUID(), requestId = randomUUID(), plain = randomUUID();
  await d.act(d.key, 'add-stock', { id: stockId, name: 'North', area: 'North', item: 'Blankets', quantity: 100, inspected: true });
  await d.act(d.key, 'add-request', { id: requestId, name: 'Whatever', area: 'Elsewhere', item: 'Blankets', quantity: 30, priority: 'High', neededBy: future(300), shelterId });
  await d.act(d.key, 'add-request', { id: plain, name: 'Yamuna Night Shelter', area: 'Kashmere Gate', item: 'Blankets', quantity: 10, priority: 'Normal' });
  assert.equal((await d.send(d.key, 'add-request', { id: randomUUID(), name: 'N', area: 'N', item: 'Blankets', quantity: 1, priority: 'Normal', shelterId: randomUUID() })).status, 404);
  const v = await d.volunteer('Ananya');
  await d.act(v.token, 'claim', { stockId, requestId, quantity: 30, capacity: 60, pickupBy: future(60), volunteer: 'Ananya' });
  await d.act(v.token, 'collect', { targetId: d.state().pickups[0].id });
  const code = (await d.read(v.token)).workspace.pickups[0].handoff;
  const sk = randomUUID();
  await d.act(d.key, 'invite', { key: sk, inviteRole: 'shelter', scope: requestId });
  await d.act(sk, 'deliver', { targetId: d.state().pickups[0].id, received: 24, handoff: code });
  const dir = (await d.read(d.key)).workspace.directory;
  const shelter = dir.shelters[0];
  assert.equal(shelter.current + shelter.past, 2, 'a linked request and a legacy request matched by name');
  assert.deepEqual([shelter.requested, shelter.delivered, shelter.fulfilmentRate, shelter.deliveries], [40, 24, 60, 1]);
  const volunteer = dir.volunteers.find((x) => x.actor === v.actor);
  assert.deepEqual([volunteer.completedTrips, volunteer.onTimeRate, volunteer.loadUnits], [1, 100, 0]);
  await d.act(d.key, 'set-shelter-active', { targetId: shelterId, active: false });
  assert.equal((await d.send(d.key, 'add-request', { id: randomUUID(), name: 'N', area: 'N', item: 'Blankets', quantity: 1, priority: 'Normal', shelterId })).status, 409, 'deactivated shelters take no new requests');
});

test('a reassignment tells both volunteers and nobody else', async () => {
  const d = await drive();
  const a = await d.volunteer('Ananya'), b = await d.volunteer('Bilal'), c = await d.volunteer('Chitra');
  const row = await d.stock('North', 30);
  await d.act(a.token, 'claim', row);
  await d.act(d.key, 'reassign', { targetId: d.state().pickups[0].id, toActor: b.actor });
  const titles = async (token) => (await d.call(d.path + '/notifications', null, token)).notifications.items.map((i) => i.title);
  assert.deepEqual(await titles(a.token), ['Your pickup was reassigned']);
  assert.deepEqual(await titles(b.token), ['A pickup was assigned to you']);
  assert.deepEqual(await titles(c.token), []);
});

test('the directory is bounded and records stay small', async () => {
  const d = await drive();
  for (let i = 0; i < 40; i++) await d.act(d.key, 'add-shelter', { name: 'Shelter ' + i, area: 'Area', capacity: 5 });
  assert.equal((await d.send(d.key, 'add-shelter', { name: 'One more', area: 'Area', capacity: 5 })).status, 409);
  for (let i = 0; i < 40; i++) await d.volunteer('Volunteer ' + i);
  const extra = await d.call(d.path + '/actions', { id: randomUUID(), type: 'add-volunteer', planVersion: d.state().version, key: randomUUID(), name: 'Extra', transport: 'Car', capacity: 5 }, d.key);
  assert.equal(extra.status, 409);
  assert.ok(JSON.stringify(d.state()).length < 60000);
});

test('an approved write-off releases the volunteer for their next run', async () => {
  const { liveLoad } = await import('./directory.mjs');
  const row = {id:'leg', owner:'v', status:'delivered', quantity:8, received:7};
  const drive = {pickups:[row]};
  assert.equal(liveLoad(drive, 'v').length, 1);
  row.writtenOff=1;
  assert.equal(liveLoad(drive, 'v').length, 0);
});
