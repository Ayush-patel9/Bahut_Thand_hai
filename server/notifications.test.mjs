import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from './api.mjs';
import { eventsFor, outdated, remindersFor } from './notifications.mjs';
import { outbox } from './push.mjs';
import { sweep } from './sweep.mjs';

process.env.WARMROUTE_PUSH = 'mock';
const future = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const SERVICE = 'https://push.mock.test/send/';
const subscription = (name) => ({ endpoint: SERVICE + name, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } });

async function drive() {
  const items = new Map();
  const store = {
    mode: 'test',
    items,
    get: async (id) => structuredClone(items.get(id)),
    remove: async (id) => { items.delete(id); },
    put: async (id, data, version) => {
      if (items.get(id)?.version !== version) return false;
      items.set(id, structuredClone(data));
      return true;
    },
    async *due() { for (const [id, value] of items) if (value.pickups) yield id; },
  };
  const call = async (path, body, key, method = body ? 'POST' : 'GET') => {
    const response = await api({ method, path, body: body && JSON.stringify(body), authorization: key && 'Bearer ' + key }, store);
    return { status: response.statusCode, ...JSON.parse(response.body) };
  };
  const { id, key } = await call('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const state = () => items.get(id);
  const act = async (token, type, fields = {}, expected = 200) => {
    const result = await call(path + '/actions', { id: randomUUID(), type, planVersion: state().version, ...fields }, token);
    assert.equal(result.status, expected, `${type}: ${result.error}`);
    return result.workspace;
  };
  const invite = async (role, scope) => {
    const token = randomUUID();
    await act(key, 'invite', { key: token, inviteRole: role, scope });
    return token;
  };
  const setup = async (name, quantity) => {
    const stockId = randomUUID(), requestId = randomUUID();
    const row = { name, quantity, area: name, item: 'Blankets' };
    await act(key, 'add-stock', { ...row, id: stockId, inspected: true });
    await act(key, 'add-request', { ...row, id: requestId, priority: 'High', neededBy: future(240) });
    return { stockId, requestId, quantity, capacity: quantity, pickupBy: future(60), volunteer: name };
  };
  const A = await setup('North', 40), B = await setup('East', 20);
  const t = { a: await invite('shelter', A.requestId), b: await invite('shelter', B.requestId), v: await invite('volunteer'), w: await invite('volunteer') };
  // Everything set up so far must not have produced alerts for anyone but the people it concerns.
  const notes = async (token) => (await call(path + '/notifications', null, token));
  const titles = async (token) => (await notes(token)).notifications?.items.map((i) => i.title) ?? [];
  return { key, A, B, ...t, act, call, path, store, state, notes, titles, id };
}

test('alerts reach only their intended recipients', async () => {
  const d = await drive();
  const before = {
    key: await d.titles(d.key), a: await d.titles(d.a), b: await d.titles(d.b), v: await d.titles(d.v), w: await d.titles(d.w),
  };
  assert.ok(before.key.every((t) => t === 'A shelter changed its request') || before.key.length === 0);
  await d.act(d.v, 'claim', d.A);
  const pickupId = d.state().pickups[0].id;
  assert.deepEqual(await d.titles(d.v), [], 'a volunteer is not told about their own claim');
  await d.act(d.v, 'collect', { targetId: pickupId });
  assert.deepEqual(await d.titles(d.a), ['Items are on the way'], 'the destination shelter hears about the collection');
  assert.deepEqual(await d.titles(d.b), [], 'another shelter hears nothing');
  assert.deepEqual(await d.titles(d.w), [], 'another volunteer hears nothing');
  const code = (await d.call(d.path, null, d.v)).workspace.pickups[0].handoff;
  await d.act(d.a, 'deliver', { targetId: pickupId, received: 30, handoff: code });
  assert.deepEqual(await d.titles(d.v), ['Delivery confirmed with a shortfall']);
  assert.ok((await d.titles(d.key)).includes('Delivery received short'));
  assert.deepEqual(await d.titles(d.a), ['Items are on the way'], 'the shelter that recorded it is not told again');
  assert.deepEqual(await d.titles(d.b), []);
  assert.deepEqual(await d.titles(d.w), []);
});

test('a shelter or coordinator edit tells the volunteers and shelter it affects', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.act(d.w, 'claim', d.B);
  const clear = async (token) => d.call(d.path + '/notifications', { op: 'clear' }, token);
  await d.call(d.path + '/notifications', { op: 'read', all: true }, d.v);
  await d.call(d.path + '/notifications', { op: 'read', all: true }, d.w);
  await clear(d.v); await clear(d.w); await clear(d.key);
  await d.act(d.a, 'edit-request', { targetId: d.A.requestId, quantity: 25, priority: 'Urgent' });
  assert.deepEqual(await d.titles(d.key), ['A shelter changed its request']);
  assert.ok((await d.titles(d.v)).includes('Your load changed') || (await d.titles(d.v)).includes('A shelter changed its request'));
  assert.deepEqual(await d.titles(d.w), [], 'a volunteer on another shelter’s pickup is not told');
  assert.deepEqual(await d.titles(d.b), []);
  assert.deepEqual(await d.titles(d.a), [], 'the editing shelter is not told about its own edit');
  await d.act(d.key, 'edit-request', { targetId: d.B.requestId, quantity: 15, priority: 'High' });
  assert.deepEqual(await d.titles(d.b), ['Your request was updated']);
  assert.ok((await d.titles(d.w)).length > 0);
});

test('expiry, reopening and hand-over notify the right people', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  const pickup = d.state().pickups[0];
  // The deadline passes while the lease is still held, so a coordinator can reopen it.
  pickup.pickupBy = future(-5);
  pickup.expiresAt = future(30);
  await d.act(d.key, 'reopen', { targetId: pickup.id });
  assert.deepEqual(await d.titles(d.v), ['Your pickup was reopened']);
  await d.act(d.w, 'claim-reopened', { targetId: pickup.id, volunteer: 'Meera', capacity: 40, pickupBy: future(90) });
  assert.ok((await d.titles(d.v)).includes('Your pickup was reassigned'));
  assert.deepEqual(await d.titles(d.w), [], 'the volunteer who took it over is not told about their own action');
  assert.ok((await d.titles(d.key)).includes('A pickup was reassigned'));
  assert.deepEqual(await d.titles(d.b), []);

  // A lease that runs out is reported to its owner and to coordinators only.
  const e = await drive();
  await e.act(e.v, 'claim', e.A);
  e.state().pickups[0].expiresAt = future(-1);
  e.state().pickups[0].pickupBy = future(-1);
  await e.call(e.path, null, e.key);
  assert.deepEqual(await e.titles(e.v), ['Your reservation expired']);
  assert.ok((await e.titles(e.key)).includes('A reservation expired'));
  assert.deepEqual(await e.titles(e.a), []);
  assert.deepEqual(await e.titles(e.w), []);
});

test('a rerouted delivery tells the shelters it concerns', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  const pickupId = d.state().pickups[0].id;
  await d.act(d.v, 'collect', { targetId: pickupId });
  await d.act(d.a, 'edit-request', { targetId: d.A.requestId, quantity: 15, priority: 'High' });
  await d.act(d.b, 'edit-request', { targetId: d.B.requestId, quantity: 45, priority: 'High' });
  const proposed = await d.act(d.key, 'revise-run', { targetId: pickupId, sourceTotal: 15, toRequestId: d.B.requestId, confirmed: true });
  assert.ok((await d.titles(d.v)).includes('Route change needs your approval'));
  assert.deepEqual((await d.titles(d.w)), []);
  await d.act(d.v, 'accept-plan', { targetId: pickupId, proposalId: proposed.pickups.find((p) => p.id === pickupId).proposal.id });
  assert.ok((await d.titles(d.b)).includes('A delivery was rerouted to you'));
  assert.ok((await d.titles(d.a)).includes('Your delivery was adjusted') || (await d.titles(d.a)).includes('Your request was updated'));
});

test('change alerts write times in IST, and a paused member gets no alerts or pushes', async () => {
  const d = await drive();
  outbox.length = 0;
  await d.act(d.v, 'claim', d.A);
  const actor = d.state().pickups[0].owner;
  await d.call(d.path + '/notifications', { op: 'subscribe', subscription: subscription('paused') }, d.v);
  const clear = async (token) => {
    await d.call(d.path + '/notifications', { op: 'read', all: true }, token);
    await d.call(d.path + '/notifications', { op: 'clear' }, token);
  };
  await clear(d.key); await clear(d.v);

  const neededBy = '2099-12-25T12:30:00.000Z';
  await d.act(d.key, 'edit-request', { targetId: d.A.requestId, quantity: 40, priority: 'Urgent', neededBy });
  const detail = (await d.notes(d.a)).notifications.items[0].body;
  assert.match(detail, /by 25 Dec, 6:00 pm IST/);
  assert.doesNotMatch(detail, /T\d\d:\d\d/, 'no raw ISO timestamps in alert text');
  await clear(d.v);

  await d.act(d.key, 'set-volunteer-active', { targetId: actor, active: false });
  const pushes = outbox.length;
  await d.act(d.key, 'edit-request', { targetId: d.A.requestId, quantity: 40, priority: 'High', neededBy });
  assert.equal(outbox.length - pushes, 0, 'no push reaches a paused volunteer’s device');
  await d.act(d.key, 'set-volunteer-active', { targetId: actor, active: true });
  assert.deepEqual(await d.titles(d.v), [], 'nothing was queued for them while paused');
});

test('deadline reminders are sent once, only while still relevant, and follow a changed deadline', async () => {
  const d = await drive();
  outbox.length = 0;
  await d.call(d.path + '/notifications', { op: 'subscribe', subscription: subscription('volunteer') }, d.v);
  await d.call(d.path + '/notifications', { op: 'subscribe', subscription: subscription('coordinator') }, d.key);
  await d.act(d.v, 'claim', { ...d.A, pickupBy: future(120) });
  const pickup = () => d.state().pickups[0];
  const now = () => new Date().toISOString();

  let result = await sweep(d.store, now());
  assert.equal(result.reminded, 0, 'two hours out is too early');
  pickup().pickupBy = future(10);
  pickup().expiresAt = pickup().pickupBy;
  for (let run = 0; run < 4; run++) result = await sweep(d.store, now());
  assert.deepEqual((await d.titles(d.v)), ['Pickup deadline soon'], 'repeated scheduler runs send one reminder');
  assert.equal(outbox.filter((m) => m.payload.title === 'Pickup deadline soon').length, 1, 'and exactly one push');
  assert.equal(outbox[0].endpoint, SERVICE + 'volunteer', 'push goes only to the owner’s device');
  assert.deepEqual(await d.titles(d.key), []);
  assert.deepEqual(await d.titles(d.w), []);

  // The deadline moves later: the old reminder disappears and a new one is created inside its window.
  pickup().pickupBy = future(14);
  pickup().expiresAt = pickup().pickupBy;
  assert.equal((await d.notes(d.v)).notifications.items.length, 0, 'the outdated reminder is hidden at once');
  await sweep(d.store, now());
  assert.equal((await d.notes(d.v)).notifications.items.length, 1);
  assert.equal(outbox.filter((m) => m.payload.title === 'Pickup deadline soon').length, 2);

  // Collected: no reminder remains.
  await d.act(d.v, 'collect', { targetId: pickup().id });
  assert.equal((await d.notes(d.v)).notifications.items.filter((i) => i.category === 'deadlines').length, 0);
  assert.deepEqual(remindersFor(d.state(), now()), []);
});

test('the pure rules suppress stale reminders and ignore unchanged workspaces', () => {
  const state = { requests: [{ id: 'r', name: 'Shelter' }], pickups: [{ id: 'p', requestId: 'r', status: 'claimed', owner: 'x', pickupBy: '2026-12-20T10:00:00.000Z' }] };
  assert.equal(remindersFor(state, '2026-12-20T09:50:00.000Z').length, 1);
  assert.equal(remindersFor(state, '2026-12-20T09:50:00.000Z')[0].body, 'Collect the items for Shelter by 20 Dec, 3:30 pm IST.', 'times read in India time, not raw UTC');
  assert.equal(remindersFor(state, '2026-12-20T09:30:00.000Z').length, 0);
  assert.equal(remindersFor(state, '2026-12-20T10:01:00.000Z').length, 0, 'never after the deadline');
  const entry = { category: 'deadlines', pickupId: 'p', ref: '2026-12-20T10:00:00.000Z' };
  assert.equal(outdated(entry, state), false);
  assert.equal(outdated({ ...entry, ref: 'old' }, state), true);
  assert.equal(outdated(entry, { ...state, pickups: [{ ...state.pickups[0], status: 'in_transit' }] }), true);
  assert.deepEqual(eventsFor(state, structuredClone(state), {}), []);
});

test('preferences are role-specific and a muted category creates nothing', async () => {
  const d = await drive();
  const post = (token, body) => d.call(d.path + '/notifications', body, token);
  assert.deepEqual((await d.notes(d.v)).notifications.categories.map((c) => c.key), ['deadlines', 'expiries', 'deliveries', 'changes']);
  assert.deepEqual((await d.notes(d.a)).notifications.categories.map((c) => c.key), ['deliveries', 'changes']);
  assert.deepEqual((await d.notes(d.key)).notifications.categories.map((c) => c.key), ['expiries', 'deliveries', 'changes']);
  assert.equal((await post(d.a, { op: 'prefs', prefs: { deadlines: false } })).status, 400, 'a shelter has no deadline reminders');
  assert.equal((await post(d.v, { op: 'prefs', prefs: { deliveries: 'no' } })).status, 400);
  assert.equal((await post(d.v, { op: 'prefs', prefs: { deadlines: false } })).status, 200);
  const pickupId = (await d.act(d.v, 'claim', { ...d.A, pickupBy: future(10) })).pickups[0].id;
  await sweep(d.store, new Date().toISOString());
  assert.deepEqual(await d.titles(d.v), [], 'a muted reminder is not recorded');
  await post(d.v, { op: 'prefs', prefs: { deadlines: true } });
  await sweep(d.store, new Date().toISOString());
  assert.deepEqual(await d.titles(d.v), ['Pickup deadline soon']);
  assert.ok(pickupId);
});

test('read and unread state, mark all, and clear', async () => {
  const d = await drive();
  const post = (token, body) => d.call(d.path + '/notifications', body, token);
  await post(d.v, { op: 'test' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  let { notifications } = await post(d.v, { op: 'test' });
  assert.equal(notifications.unread, 2);
  const [first] = notifications.items;
  ({ notifications } = await post(d.v, { op: 'read', ids: [first.id] }));
  assert.equal(notifications.unread, 1);
  ({ notifications } = await post(d.v, { op: 'unread', ids: [first.id] }));
  assert.equal(notifications.unread, 2);
  ({ notifications } = await post(d.v, { op: 'read', all: true }));
  assert.equal(notifications.unread, 0);
  assert.equal((await post(d.v, { op: 'read' })).status, 400);
  ({ notifications } = await post(d.v, { op: 'clear' }));
  assert.equal(notifications.items.length, 0);
  assert.equal((await d.notes(d.w)).notifications.items.length, 0, 'another member’s centre is unaffected');
});

test('push subscriptions: validation, no open endpoints, denied permission and expired devices', async () => {
  const d = await drive();
  outbox.length = 0;
  const post = (token, body) => d.call(d.path + '/notifications', body, token);
  const bad = [
    { endpoint: 'http://push.mock.test/x', keys: subscription('x').keys },
    { endpoint: 'https://internal.example.com/hook', keys: subscription('x').keys },
    { endpoint: 'https://169.254.169.254/latest', keys: subscription('x').keys },
    { endpoint: 'https://user:pass@fcm.googleapis.com/x', keys: subscription('x').keys },
    { endpoint: SERVICE + 'x', keys: { p256dh: '<script>', auth: 'x' } },
    { endpoint: SERVICE + 'x' },
    'nope',
  ];
  for (const sub of bad) assert.equal((await post(d.v, { op: 'subscribe', subscription: sub })).status, 400, JSON.stringify(sub).slice(0, 60));
  assert.equal((await post(d.v, { op: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: subscription('x').keys } })).status, 200, 'a real push service host is accepted');
  await post(d.v, { op: 'unsubscribe' });

  // Permission denied: the member never subscribes, so nothing is pushed, and the centre still fills.
  await post(d.v, { op: 'test' });
  assert.equal(outbox.length, 0);
  assert.equal((await d.notes(d.v)).notifications.items.length, 1);
  assert.equal((await d.notes(d.v)).notifications.push.subscribed, false);

  // A subscription the push service reports as gone is dropped after the next send.
  await post(d.v, { op: 'subscribe', subscription: subscription('gone') });
  await post(d.v, { op: 'subscribe', subscription: subscription('alive') });
  assert.equal((await d.notes(d.v)).notifications.push.devices, 2);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await post(d.v, { op: 'test' });
  assert.equal((await d.notes(d.v)).notifications.push.devices, 1);
  assert.deepEqual(outbox.map((m) => m.endpoint), [SERVICE + 'alive']);
  assert.equal((await d.notes(d.w)).notifications.push.devices, 0, 'devices are per member');
  assert.equal(JSON.stringify(await d.notes(d.w)).includes('alive'), false, 'subscription details are never returned to other members');
  assert.equal(JSON.stringify(await d.notes(d.v)).includes('p256dh'), false, 'key material is never returned');
});

test('access control: other drives, anonymous callers, demo drives and wrong methods', async () => {
  const d = await drive();
  const other = await drive();
  await d.call(d.path + '/notifications', { op: 'test' }, d.v);
  assert.equal((await d.call(d.path + '/notifications', null, other.key)).status, 403, 'another drive’s coordinator');
  assert.equal((await d.call(d.path + '/notifications', { op: 'read', all: true }, other.v)).status, 403);
  assert.equal((await d.call(d.path + '/notifications')).status, 403, 'anonymous');
  assert.equal((await d.call(d.path + '/notifications', null, randomUUID())).status, 403, 'forged token');
  assert.equal((await d.call(d.path + '/notifications', null, d.key, 'DELETE')).status, 405);
  assert.equal((await d.call(d.path + '/notifications', { op: 'bogus' }, d.v)).status, 400);
  assert.equal((await d.notes(d.w)).notifications.items.length, 0);
  const demo = await d.call('/api/workspaces', { mode: 'demo' });
  assert.equal((await d.call(`/api/workspaces/${demo.id}/notifications`)).status, 403, 'public demo drives have no notification centre');
});

test('notification storage stays bounded', async () => {
  const d = await drive();
  const post = (body) => d.call(d.path + '/notifications', body, d.v);
  for (let i = 0; i < 60; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    await post({ op: 'test' });
  }
  const { notifications } = await d.notes(d.v);
  assert.ok(notifications.items.length <= 40);
  assert.ok(JSON.stringify(d.store.items.get(`note:${d.id}:${d.state().access.find((a) => a.role === 'volunteer').actor}`)).length < 20000);
  for (let i = 0; i < 6; i++) await post({ op: 'subscribe', subscription: subscription('dev' + i) });
  assert.equal((await d.notes(d.v)).notifications.push.devices, 3, 'a member keeps at most three devices');
});
