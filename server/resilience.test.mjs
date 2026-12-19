import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { api } from './api.mjs';
import { applyCommand, initialWorkspace } from './domain.mjs';
import { makeStore } from './store.mjs';
import { createWorkspaceTable } from '../scripts/create-table.mjs';
import { startLocalDatabase } from '../scripts/local-database.mjs';
import { capacityReport } from '../scripts/stress-capacity.mjs';

if (process.env.WARMROUTE_TABLE && !process.env.DYNAMODB_ENDPOINT) throw new Error('Use a local DynamoDB endpoint for integration tests.');
const directory = await mkdtemp(join(tmpdir(), 'warmroute-resilience-'));
process.env.WARMROUTE_DATA_DIR = directory;
let database;
if (!process.env.WARMROUTE_TABLE && process.env.WARMROUTE_STORAGE !== 'file') {
  database = await startLocalDatabase({ memory: true });
  Object.assign(process.env, database.environment);
}
after(async () => {
  await database?.stop();
  await rm(directory, { recursive: true, force: true });
});
if (database) await createWorkspaceTable();
const store = makeStore();

async function newDrive() {
  const result = await api({ method: 'POST', path: '/api/workspaces', body: '{"mode":"empty"}' }, store);
  assert.equal(result.statusCode, 201);
  const { id, key } = JSON.parse(result.body);
  return { id, key };
}
const send = (drive, change, adapter = store) => api({ method: 'POST', path: `/api/workspaces/${drive.id}/actions`, authorization: 'Bearer ' + drive.key,
  body: JSON.stringify({ planVersion: 1, ...change }) }, adapter);
const lot = (name) => ({ id: randomUUID(), type: 'add-stock', name, area: 'North', item: 'Blankets', quantity: 5, inspected: true });
const lots = async (drive) => (await store.get(drive.id)).stock;

test('retained history is bounded so a drive never fills its single document', () => {
  const now = new Date().toISOString();
  let state = applyCommand(initialWorkspace('empty', now), { id: randomUUID(), type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 100, inspected: true }, now);
  const stockId = state.stock[0].id;
  let last;
  for (let i = 0; i < 400; i++) {
    last = { id: randomUUID(), type: 'edit-stock', targetId: stockId, quantity: 100 + (i % 2), planVersion: state.version };
    state = applyCommand(state, last, now);
  }
  assert.equal(state.activity.length, 60);
  assert.equal(state.applied.length, 240);
  assert.equal(applyCommand(state, last, now), state, 'a recent retry is still recognised');
  assert.ok(JSON.stringify(state).length < 40_000);
});

test('capacity review passes at every documented cap', () => {
  assert.deepEqual(capacityReport().failed, []);
});

test(`a write that is saved but whose answer is lost applies once on retry · ${store.mode}`, async () => {
  const drive = await newDrive();
  const change = lot('Lost answer');
  let dropped = 0;
  // Drives are saved through commit (the drive and its passbook line together), so the fault goes there.
  const flaky = { ...store, async commit(...args) {
    const saved = await store.commit(...args);
    if (saved && !dropped++) throw new Error('connection reset after commit');
    return saved;
  } };
  const first = await send(drive, change, flaky);
  assert.equal(first.statusCode, 500, 'the client sees a failure');
  assert.equal((await lots(drive)).length, 1, 'the change was in fact saved');
  const retry = await send(drive, change);
  assert.equal(retry.statusCode, 200);
  assert.equal(JSON.parse(retry.body).workspace.stock.length, 1);
  assert.equal((await lots(drive)).length, 1);
  assert.equal((await store.get(drive.id)).activity.filter((e) => e.id === change.id).length, 1);
});

test(`a write that fails before saving leaves no trace and applies once on retry · ${store.mode}`, async () => {
  const drive = await newDrive();
  const change = lot('Never saved');
  let failures = 0;
  const flaky = { ...store, async commit(...args) {
    if (!failures++) throw new Error('connection reset before commit');
    return store.commit(...args);
  } };
  assert.equal((await send(drive, change, flaky)).statusCode, 500);
  assert.equal((await lots(drive)).length, 0);
  assert.equal((await send(drive, change)).statusCode, 200);
  assert.equal((await send(drive, change)).statusCode, 200);
  assert.equal((await lots(drive)).length, 1);
});

test(`lost conditional writes are retried, and a persistent conflict changes nothing · ${store.mode}`, async () => {
  const drive = await newDrive();
  let losses = 3;
  const contended = { ...store, async commit(...args) { return losses-- > 0 ? false : store.commit(...args); } };
  const change = lot('After three conflicts');
  assert.equal((await send(drive, change, contended)).statusCode, 200);
  assert.equal((await lots(drive)).length, 1);

  const always = { ...store, commit: async () => false };
  const refused = await send(drive, lot('Never wins'), always);
  assert.equal(refused.statusCode, 409);
  assert.match(JSON.parse(refused.body).error, /another update/i);
  assert.equal(JSON.parse(refused.body).retry, true, 'a lost race is marked so the client can send it again');
  assert.equal((await lots(drive)).length, 1);
});

test(`20 simultaneous valid writes to one drive all succeed exactly once · ${store.mode}`, async () => {
  const drive = await newDrive();
  const changes = Array.from({ length: 20 }, (_, i) => lot('Lot ' + i));
  const results = await Promise.all(changes.map((change) => send(drive, change)));
  assert.deepEqual(results.map((r) => r.statusCode), Array(20).fill(200));
  const stored = await lots(drive);
  assert.equal(stored.length, 20);
  assert.equal(new Set(stored.map((s) => s.id)).size, 20);
});

test(`other drives and unauthenticated callers cannot read or write · ${store.mode}`, async () => {
  const [a, b] = [await newDrive(), await newDrive()];
  const read = (id, key) => api({ method: 'GET', path: '/api/workspaces/' + id, authorization: key && 'Bearer ' + key }, store);
  assert.equal((await read(a.id, a.key)).statusCode, 200);
  assert.equal((await read(a.id, b.key)).statusCode, 403);
  assert.equal((await read(a.id)).statusCode, 403);
  assert.equal((await send({ id: a.id, key: b.key }, lot('Intruder'))).statusCode, 403);
  assert.equal((await lots(a)).length, 0);
});
