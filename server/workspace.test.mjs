import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { api } from './api.mjs';
import { applyCommand, initialWorkspace, workspaceView } from './domain.mjs';
import { makeStore } from './store.mjs';
import { createWorkspaceTable } from '../scripts/create-table.mjs';
import { startLocalDatabase } from '../scripts/local-database.mjs';

if (process.env.WARMROUTE_TABLE && !process.env.DYNAMODB_ENDPOINT) {
  throw new Error('Use a local DynamoDB endpoint for integration tests.');
}
const directory = await mkdtemp(join(tmpdir(), 'warmroute-test-'));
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

function command(type, fields) {
  return { id: randomUUID(), type, ...fields };
}

async function newDemo() {
  const result = await api({ method: 'POST', path: '/api/workspaces', body: '{"mode":"demo"}' }, store);
  assert.equal(result.statusCode, 201);
  return JSON.parse(result.body);
}

function action(id, change, adapter = store) {
  return api({ method: 'POST', path: `/api/workspaces/${id}/actions`, body: JSON.stringify(change) }, adapter);
}

test('planner allocates urgent needs first without promising overlapping stock', () => {
  const now = new Date().toISOString();
  let workspace = initialWorkspace('empty', now);
  workspace = applyCommand(workspace, command('add-stock', { name: 'Campus', area: 'Civil Lines', item: 'Blankets', quantity: 20 }), now);
  workspace = applyCommand(workspace, command('add-request', { name: 'Later', area: 'Civil Lines', item: 'Blankets', quantity: 20, priority: 'Normal' }), now);
  workspace = applyCommand(workspace, command('add-request', { name: 'Tonight', area: 'Civil Lines', item: 'Blankets', quantity: 16, priority: 'Urgent' }), now);
  const view = workspaceView(workspace, 'test');
  assert.deepEqual(view.matches.map((match) => [
    view.requests.find((entry) => entry.id === match.requestId).name, match.quantity, match.sameArea,
  ]), [['Tonight', 16, true], ['Later', 4, true]]);
});

test(`parallel claims from the same snapshot persist exactly one reservation · ${store.mode}`, async () => {
  const { id } = await newDemo();
  let arrived = 0;
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  const staleReads = {
    ...store,
    async get(workspaceId) {
      const value = await store.get(workspaceId);
      arrived += 1;
      if (arrived === 2) unblock();
      if (arrived <= 2) await gate;
      return value;
    },
  };
  const base = { stockId: 's1', requestId: 'n1', quantity: 36 };
  const attempts = [
    command('claim', { ...base, volunteer: 'Asha' }),
    command('claim', { ...base, volunteer: 'Meera' }),
  ];
  const results = await Promise.all(attempts.map((attempt) => action(id, attempt, staleReads)));
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  const winner = attempts[results.findIndex((result) => result.statusCode === 200)];
  const replay = await action(id, winner);
  assert.equal(replay.statusCode, 200);
  const state = JSON.parse(replay.body).workspace;
  assert.equal(state.pickups.length, 5);
  assert.equal(state.version, 2);
  assert.equal(state.requests.find((entry) => entry.id === 'n1').remaining, 0);
  assert.equal(state.stock.find((entry) => entry.id === 's1').available, 24);
});

test('collect, deliver and release preserve demand and inventory totals', async () => {
  const { id } = await newDemo();
  const belowReserved = await action(id, command('edit-request', { targetId: 'n2', quantity: 19, priority: 'Urgent' }));
  assert.equal(belowReserved.statusCode, 409);

  for (const [type, targetId] of [['release', 'p4'], ['deliver', 'p3']]) {
    assert.equal((await action(id, command(type, { targetId }))).statusCode, 200);
  }
  const claim = command('claim', { stockId: 's2', requestId: 'n2', quantity: 20, volunteer: 'Sam' });
  assert.equal((await action(id, claim)).statusCode, 200);
  assert.equal((await action(id, command('deliver', { targetId: claim.id }))).statusCode, 409);
  assert.equal((await action(id, command('collect', { targetId: claim.id }))).statusCode, 200);

  const delivered = await action(id, command('deliver', { targetId: claim.id }));
  assert.equal(delivered.statusCode, 200);
  const { workspace } = JSON.parse(delivered.body);
  assert.deepEqual(workspace.requests.find((entry) => entry.id === 'n2').delivered, 32);
  assert.deepEqual(workspace.requests.find((entry) => entry.id === 'n2').remaining, 3);
  assert.deepEqual(workspace.stock.find((entry) => entry.id === 's2').available, 12);
  assert.equal(workspace.activity[0].kind, 'deliver');
});
