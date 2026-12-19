import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from './api.mjs';
import { initialWorkspace, workspaceView } from './domain.mjs';

const future = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

// Private drive on an in-memory store that also keeps the separate location items.
async function drive() {
  let state;
  const side = new Map(), other = new Map();
  const store = {
    mode: 'test',
    side,
    get: async (id) => id.startsWith('note:') ? structuredClone(other.get(id)) : id.startsWith('loc:') ? structuredClone(side.get(id)) : structuredClone(state),
    remove: async (id) => { side.delete(id); other.delete(id); },
    put: async (id, data, version) => {
      if (id.startsWith('note:')) {
        if (other.get(id)?.version !== version) return false;
        other.set(id, structuredClone(data));
        return true;
      }
      if (id.startsWith('loc:')) {
        if (side.get(id)?.version !== version) return false;
        side.set(id, structuredClone(data));
        return true;
      }
      if (state?.version !== version) return false;
      state = structuredClone(data);
      return true;
    },
  };
  const call = async (path, body, key, method = body ? 'POST' : 'GET') => {
    const response = await api({ method, path, body: body && JSON.stringify(body), authorization: key && 'Bearer ' + key }, store);
    return { status: response.statusCode, ...JSON.parse(response.body) };
  };
  const { id, key } = await call('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const act = async (token, type, fields = {}, expected = 200) => {
    const result = await call(path + '/actions', { id: randomUUID(), type, planVersion: state.version, ...fields }, token);
    assert.equal(result.status, expected, `${type}: ${result.error}`);
    return result.workspace;
  };
  const invite = async (role, scope) => {
    const token = randomUUID();
    await act(key, 'invite', { key: token, inviteRole: role, scope });
    return token;
  };
  const setup = async (name, quantity, point) => {
    const stockId = randomUUID(), requestId = randomUUID();
    const row = { name, quantity, area: name, item: 'Blankets' };
    await act(key, 'add-stock', { ...row, id: stockId, inspected: true, mapPoint: point });
    await act(key, 'add-request', { ...row, id: requestId, priority: 'High', neededBy: future(180), mapPoint: point });
    return { stockId, requestId, quantity, capacity: quantity, pickupBy: future(30), volunteer: name };
  };
  const A = await setup('North', 40, [28.68, 77.22]);
  const B = await setup('East', 20, [28.64, 77.30]);
  const tokens = { a: await invite('shelter', A.requestId), b: await invite('shelter', B.requestId), v: await invite('volunteer'), w: await invite('volunteer') };
  const share = (token, body) => call(path + '/location', body, token);
  const locations = (token) => call(path + '/location', null, token);
  return { key, A, B, ...tokens, act, call, path, share, locations, store, state: () => state, id };
}
const here = { state: 'sharing', consent: true, lat: 28.6139, lon: 77.209, accuracy: 12 };

test('sharing needs an active trip, consent and valid coordinates', async () => {
  const d = await drive();
  assert.equal((await d.share(d.v, here)).status, 409, 'no active trip yet');
  await d.act(d.v, 'claim', d.A);
  const ask = { ...here };
  delete ask.consent;
  assert.equal((await d.share(d.v, ask)).status, 400, 'consent is required the first time');
  assert.equal((await d.share(d.v, { ...here, lat: 95 })).status, 400);
  assert.equal((await d.share(d.v, { ...here, lon: 'x' })).status, 400);
  assert.equal((await d.share(d.v, { state: 'walking' })).status, 400);
  assert.equal((await d.share(d.v, here)).status, 200);
  delete ask.lat;
  assert.equal((await d.share(d.v, { ...ask, state: 'sharing' })).status, 400, 'a fix is required');
  const later = { ...here, lat: 28.62 };
  delete later.consent;
  assert.equal((await d.share(d.v, later)).status, 200, 'consent is remembered for this trip');
});

test('only authorised members can retrieve a location and each volunteer sees only their own', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.act(d.w, 'claim', d.B);
  await d.share(d.v, here);
  await d.share(d.w, { ...here, lat: 28.5, lon: 77.1 });
  const coordinator = await d.locations(d.key);
  assert.equal(coordinator.status, 200);
  assert.deepEqual(coordinator.locations.map((l) => l.state), ['sharing', 'sharing']);
  assert.ok(coordinator.locations.every((l) => l.ageSeconds <= 2 && l.stale === false));
  const own = await d.locations(d.v);
  assert.equal(own.locations.length, 1);
  assert.equal(own.locations[0].lat, 28.6139);
  assert.equal((await d.locations(d.a)).status, 403, 'a shelter cannot read locations');
  assert.equal((await d.locations(d.b)).status, 403);
  assert.equal((await d.locations()).status, 403, 'anonymous');
  assert.equal((await d.locations(randomUUID())).status, 403, 'forged token');
  assert.equal((await d.share(d.key, here)).status, 403, 'a coordinator cannot post a volunteer position');
  assert.equal((await d.share(d.a, here)).status, 403);
  const stranger = await drive();
  assert.equal((await d.call(d.path + '/location', null, stranger.key)).status, 403, 'another drive’s coordinator is refused');
  assert.equal((await d.call(d.path + '/location', null, stranger.v)).status, 403);
  assert.equal((await d.call(d.path + '/location', null, d.key, 'DELETE')).status, 405);
});

test('public demo drives never carry positions', async () => {
  const demo = await api({ method: 'POST', path: '/api/workspaces', body: '{"mode":"demo"}' }, { mode: 'test', get: async () => initialWorkspace('demo'), put: async () => true, remove: async () => {} });
  const { id } = JSON.parse(demo.body);
  const store = { mode: 'test', get: async () => initialWorkspace('demo'), put: async () => true, remove: async () => {} };
  const response = await api({ method: 'POST', path: `/api/workspaces/${id}/location`, body: JSON.stringify(here) }, store);
  assert.equal(response.statusCode, 403);
  const read = await api({ method: 'GET', path: `/api/workspaces/${id}/location` }, store);
  assert.equal(read.statusCode, 403);
});

test('pause hides the position, stop deletes it and nothing but the latest fix is kept', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  for (let i = 0; i < 12; i++) await d.share(d.v, { ...here, lat: 28.6 + i / 1000 });
  assert.equal(d.store.side.size, 1, 'one item per volunteer, never a trail');
  const [stored] = [...d.store.side.values()];
  assert.equal(stored.lat, 28.611, 'only the newest fix remains');
  assert.deepEqual(Object.keys(stored).sort(), ['accuracy', 'actor', 'at', 'consentAt', 'lat', 'lon', 'state', 'tripRoots', 'version']);
  const paused = await d.share(d.v, { state: 'paused' });
  assert.equal(paused.status, 200);
  const view = (await d.locations(d.key)).locations[0];
  assert.deepEqual([view.state, view.lat, view.lon], ['paused', undefined, undefined]);
  assert.equal([...d.store.side.values()][0].lat, undefined, 'the stored coordinates are erased on pause');
  assert.equal((await d.share(d.v, here)).status, 200, 'resume without asking again');
  assert.equal((await d.share(d.v, { state: 'stopped' })).status, 200);
  assert.equal(d.store.side.size, 0);
  assert.equal((await d.locations(d.key)).locations[0].state, 'off');
});

test('stale positions are flagged and old ones disappear', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  const [key] = d.store.side.keys();
  d.store.side.get(key).at = new Date(Date.now() - 120_000).toISOString();
  let row = (await d.locations(d.key)).locations[0];
  assert.equal(row.stale, true);
  assert.ok(row.ageSeconds >= 119);
  d.store.side.get(key).at = new Date(Date.now() - 1_000_000).toISOString();
  row = (await d.locations(d.key)).locations[0];
  assert.equal(row.state, 'off');
  assert.equal(row.lat, undefined);
});

test('deactivating a volunteer clears their live location and leaves the pickup reserved', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  const pickup = d.state().pickups[0];
  await d.act(d.key, 'set-volunteer-active', { targetId: pickup.owner, active: false });
  assert.equal(d.store.side.size, 0);
  assert.deepEqual((await d.locations(d.key)).locations, []);
  assert.equal((await d.share(d.v, here)).status, 403);
  assert.equal(d.state().pickups[0].status, 'claimed');
});

test('delivery, release, cancellation and expiry stop sharing automatically', async () => {
  // Delivery by the shelter
  let d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  await d.act(d.v, 'collect', { targetId: d.state().pickups[0].id });
  assert.equal(d.store.side.size, 1);
  const code = (await d.call(d.path, null, d.v)).workspace.pickups[0].handoff;
  await d.act(d.a, 'deliver', { targetId: d.state().pickups[0].id, received: 40, handoff: code });
  assert.equal(d.store.side.size, 0, 'delivery removed the position');
  assert.equal((await d.share(d.v, here)).status, 409);

  // Release before collection
  d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  await d.act(d.v, 'release', { targetId: d.state().pickups[0].id });
  assert.equal(d.store.side.size, 0);

  // Cancellation by the shelter shrinks the claimed pickup to nothing
  d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  await d.act(d.a, 'edit-request', { targetId: d.A.requestId, quantity: 0, priority: 'High' });
  assert.equal(d.store.side.size, 0, 'a cancelled pickup stops sharing');

  // Expiry of an uncollected reservation
  d = await drive();
  await d.act(d.v, 'claim', d.A);
  await d.share(d.v, here);
  d.state().pickups[0].expiresAt = future(-1);
  d.state().pickups[0].pickupBy = future(-1);
  await d.call(d.path, null, d.key);
  assert.equal(d.store.side.size, 0, 'expiry removed the position');
});

test('a shelter change mid-trip proposes a revised route, keeps sharing and respects driver approval', async () => {
  const d = await drive();
  await d.act(d.v, 'claim', d.A);
  const pickupId = d.state().pickups[0].id;
  await d.act(d.v, 'collect', { targetId: pickupId });
  await d.share(d.v, here);
  await d.act(d.a, 'edit-request', { targetId: d.A.requestId, quantity: 15, priority: 'High' });
  await d.act(d.b, 'edit-request', { targetId: d.B.requestId, quantity: 45, priority: 'High' });
  const proposed = await d.act(d.key, 'revise-run', { targetId: pickupId, sourceTotal: 15, toRequestId: d.B.requestId, confirmed: true });
  const proposal = proposed.pickups.find((p) => p.id === pickupId).proposal;
  assert.ok(proposal.legs.every((l) => ['keep', 'send', 'back'].includes(l.leg) && l.requestId && l.stockId));
  assert.ok(proposal.legs.some((l) => l.requestId === d.B.requestId && l.leg === 'send'));
  assert.equal(d.state().pickups[0].status, 'in_transit', 'nothing moves before the driver accepts');
  assert.equal((await d.locations(d.key)).locations[0].state, 'sharing');
  await d.act(d.w, 'accept-plan', { targetId: pickupId, proposalId: proposal.id }, 403);
  const accepted = await d.act(d.v, 'accept-plan', { targetId: pickupId, proposalId: proposal.id });
  assert.ok(accepted.pickups.every((p) => p.owner === (accepted.pickups[0].owner)));
  const row = (await d.locations(d.key)).locations[0];
  assert.equal(row.state, 'sharing', 'the same trip keeps sharing across the reroute');
  assert.equal(row.pickupIds.length, accepted.pickups.filter((p) => ['in_transit', 'return_due'].includes(p.status)).length);
});

test('stock and requests accept public area map points', async () => {
  const d = await drive();
  const view = workspaceView(d.state(), 'test');
  assert.deepEqual(view.stock.map((s) => s.mapPoint), [[28.64, 77.3], [28.68, 77.22]]);
  await d.act(d.key, 'edit-stock', { targetId: d.A.stockId, quantity: 40, mapPoint: [28.7, 77.1] });
  assert.deepEqual(d.state().stock.find((s) => s.id === d.A.stockId).mapPoint, [28.7, 77.1]);
  await d.act(d.key, 'edit-stock', { targetId: d.A.stockId, quantity: 40, mapPoint: [200, 0] }, 400);
});
