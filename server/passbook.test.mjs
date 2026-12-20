import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { api } from './api.mjs';
import { sweep } from './sweep.mjs';
import { makeStore } from './store.mjs';
import { entryFor } from './ledger.mjs';
import { storyWorkspace } from './story.mjs';
import { createWorkspaceTable } from '../scripts/create-table.mjs';
import { startLocalDatabase } from '../scripts/local-database.mjs';

if (process.env.WARMROUTE_TABLE && !process.env.DYNAMODB_ENDPOINT) throw new Error('Use a local DynamoDB endpoint for integration tests.');
const directory = await mkdtemp(join(tmpdir(), 'warmroute-passbook-'));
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

const create = async (mode, adapter = store) => {
  const result = await api({ method: 'POST', path: '/api/workspaces', body: JSON.stringify({ mode }) }, adapter);
  assert.equal(result.statusCode, 201, result.body);
  return JSON.parse(result.body);
};
const act = (drive, change, key = drive.key, adapter = store) => api({ method: 'POST', path: `/api/workspaces/${drive.id}/actions`,
  authorization: key ? 'Bearer ' + key : undefined, body: JSON.stringify({ id: randomUUID(), ...change }) }, adapter);
const passbook = async (drive, key = drive.key) => {
  const result = await api({ method: 'GET', path: `/api/workspaces/${drive.id}/ledger`, authorization: key ? 'Bearer ' + key : undefined }, store);
  return { status: result.statusCode, ...JSON.parse(result.body) };
};
const soon = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

test(`25 claims for the same 20 blankets give one winner, and the passbook adds up · ${store.mode}`, async () => {
  const drive = await create('story');
  const claims = Array.from({ length: 25 }, (_, i) => act(drive, { type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 20,
    volunteer: `Volunteer ${i + 1}`, pickupBy: soon(30) }));
  const results = await Promise.all(claims);
  assert.equal(results.filter((r) => r.statusCode === 200).length, 1);
  assert.equal(results.filter((r) => r.statusCode === 409 && !JSON.parse(r.body).retry).length, 24, 'the others are refused, not left unsure');
  const { ledger } = await passbook(drive);
  assert.equal(ledger.tally.ok, true, JSON.stringify(ledger.tally.problems));
  assert.equal(ledger.lines.length, 2);
  assert.deepEqual(ledger.tally.lots.find((lot) => lot.stockId === 'lot-blankets').holders, { [`held:${ledger.lines[1].actionId}`]: 20 });
});

test(`25 single-blanket claims on 20 give 20 yeses and 5 refusals · ${store.mode}`, async () => {
  const drive = await create('story');
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => act(drive, { type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva',
    quantity: 1, volunteer: `Volunteer ${i + 1}`, pickupBy: soon(30) })));
  const codes = results.map((r) => r.statusCode);
  assert.equal(codes.filter((code) => code === 200).length, 20, JSON.stringify(results.filter((r) => r.statusCode !== 200).map((r) => r.body)));
  assert.equal(codes.filter((code) => code === 409).length, 5);
  for (const refused of results.filter((r) => r.statusCode === 409)) assert.match(JSON.parse(refused.body).error, /no longer in the delivery plan/);
  const { ledger } = await passbook(drive);
  assert.equal(ledger.tally.ok, true);
  assert.equal(ledger.through, 21);
  const blankets = ledger.tally.lots.find((lot) => lot.stockId === 'lot-blankets');
  assert.equal(blankets.counted, 20);
  assert.equal(Object.keys(blankets.holders).length, 20, 'each blanket is promised to a different person');
});

test(`a saved drive and its line go together · ${store.mode}`, async () => {
  const id = randomUUID();
  const now = new Date().toISOString();
  const first = storyWorkspace(now);
  first.ledgerFrom = 1;
  const opening = entryFor({ drive: id, before: null, after: first, at: now });
  assert.equal(await store.commit(id, first, undefined, opening), true);
  assert.equal(await store.commit(id, first, undefined, opening), false, 'creating the same ID twice fails');

  const next = { ...structuredClone(first), version: 2, title: 'Changed' };
  const line = entryFor({ drive: id, before: first, after: next, at: now });
  if (database) {
    // A line for version 2 already exists, so the drive half of the transaction is not saved either.
    assert.equal(await store.commit(randomUUID(), { ...structuredClone(first), version: 2 }, undefined, line), true);
    assert.equal(await store.commit(id, next, 1, line), false);
    assert.equal((await store.get(id)).version, 1, 'the drive is unchanged');
    assert.deepEqual((await store.ledger(id, 5)).map((l) => l.version), [1, 2]);
    return;
  }
  // The file adapter appends the line first; a line left above the drive's version by a crash is ignored on read,
  // and the retried change writes it again.
  assert.equal(await store.commit(id, { ...next, version: 3 }, 2, { ...line, version: 3, from: 2 }), false, 'a stale version saves nothing');
  assert.equal(await store.commit(id, next, 1, line), true);
  assert.equal((await store.get(id)).title, 'Changed');
  assert.deepEqual((await store.ledger(id, 2)).map((l) => l.version), [1, 2]);
});

test(`a passbook longer than one page reads completely · ${store.mode}`, async () => {
  const drive = await create('own');
  for (let i = 0; i < 9; i++) {
    const result = await act(drive, { type: 'add-stock', name: `Bag ${i}`, area: 'Saket', item: 'Blankets', quantity: i + 1, inspected: true });
    assert.equal(result.statusCode, 200);
  }
  const lines = await store.ledger(drive.id, 10, { pageSize: 3 });
  assert.deepEqual(lines.map((line) => line.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const { ledger } = await passbook(drive);
  assert.equal(ledger.tally.ok, true);
  assert.equal(ledger.tally.lots.reduce((sum, lot) => sum + lot.counted, 0), 45);
});

test(`every drive write goes through the passbook, including expiry and the sweep · ${store.mode}`, async () => {
  const guarded = { ...store, put(id, ...rest) {
    if (/^[0-9a-f-]{36}$/.test(id)) assert.fail('a drive was written without its passbook line');
    return store.put(id, ...rest);
  } };
  const drive = await create('empty', guarded);
  const send = (change, key = drive.key) => act(drive, change, key, guarded);
  assert.equal((await send({ type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 10, inspected: true })).statusCode, 200);
  const state = JSON.parse((await send({ type: 'add-request', name: 'Shelter', area: 'North', item: 'Blankets', quantity: 10, priority: 'High' })).body).workspace;
  const volunteer = randomUUID();
  assert.equal((await send({ type: 'add-volunteer', name: 'Priya', key: volunteer, phone: '98100 00000', capacity: 20, transport: 'Car' })).statusCode, 200);
  const view = JSON.parse((await api({ method: 'GET', path: `/api/workspaces/${drive.id}`, authorization: 'Bearer ' + volunteer }, guarded)).body).workspace;
  const claimed = await send({ type: 'claim', stockId: state.stock[0].id, requestId: state.requests[0].id, quantity: 4, volunteer: 'Priya', capacity: 4,
    pickupBy: soon(1), planVersion: view.version }, volunteer);
  assert.equal(claimed.statusCode, 200, claimed.body);
  // The claim's lease runs out; the sweep releases it through the same path.
  const stored = await store.get(drive.id);
  stored.pickups[0].expiresAt = new Date(Date.now() - 1000).toISOString();
  stored.version += 1;
  stored.ledgerFrom = stored.ledgerFrom ?? 1;
  await store.commit(drive.id, stored, stored.version - 1, entryFor({ drive: drive.id, before: await store.get(drive.id), after: stored, at: new Date().toISOString() }));
  const result = await sweep(guarded, new Date().toISOString());
  assert.ok(result.released >= 1);
  const { ledger } = await passbook(drive);
  assert.equal(ledger.tally.ok, true, JSON.stringify(ledger.tally.problems));
  assert.equal(ledger.lines.at(-1).kind, 'expire');
  // A retried action writes no second line.
  const change = { id: randomUUID(), type: 'edit-stock', targetId: state.stock[0].id, quantity: 12, planVersion: ledger.through };
  const once = await api({ method: 'POST', path: `/api/workspaces/${drive.id}/actions`, authorization: 'Bearer ' + drive.key, body: JSON.stringify(change) }, guarded);
  const twice = await api({ method: 'POST', path: `/api/workspaces/${drive.id}/actions`, authorization: 'Bearer ' + drive.key, body: JSON.stringify(change) }, guarded);
  assert.equal(once.statusCode, 200);
  assert.equal(twice.statusCode, 200);
  assert.equal((await passbook(drive)).ledger.lines.filter((line) => line.actionId === change.id).length, 1);
});

test(`each member sees only their part of the passbook, and totals stay with coordinators · ${store.mode}`, async () => {
  const drive = await create('empty');
  const other = await create('empty');
  const send = (change, key) => act(drive, change, key);
  const state = JSON.parse((await send({ type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 30, inspected: true })).body).workspace;
  let latest = JSON.parse((await send({ type: 'add-request', name: 'Seva', area: 'North', item: 'Blankets', quantity: 10, priority: 'High' })).body).workspace;
  latest = JSON.parse((await send({ type: 'add-request', name: 'Asha', area: 'North', item: 'Blankets', quantity: 10, priority: 'High' })).body).workspace;
  const [priya, ravi, seva] = [randomUUID(), randomUUID(), randomUUID()];
  await send({ type: 'add-volunteer', name: 'Priya', key: priya, phone: '98100 00001', capacity: 20, transport: 'Car' });
  await send({ type: 'add-volunteer', name: 'Ravi', key: ravi, phone: '98100 00002', capacity: 20, transport: 'Car' });
  const sevaRequest = latest.requests.find((r) => r.name === 'Seva');
  await send({ type: 'invite', inviteRole: 'shelter', scope: sevaRequest.id, key: seva });
  const read = async (key) => JSON.parse((await api({ method: 'GET', path: `/api/workspaces/${drive.id}`, authorization: 'Bearer ' + key }, store)).body).workspace;
  let view = await read(priya);
  const match = (name) => view.matches.find((m) => view.requests.find((r) => r.id === m.requestId).name === name);
  const first = await send({ type: 'claim', ...match('Seva'), volunteer: 'Priya', capacity: 10, pickupBy: soon(30), planVersion: view.version }, priya);
  assert.equal(first.statusCode, 200, first.body);
  view = await read(ravi);
  assert.equal((await send({ type: 'claim', ...match('Asha'), volunteer: 'Ravi', capacity: 10, pickupBy: soon(30), planVersion: view.version }, ravi)).statusCode, 200);

  const full = await passbook(drive);
  assert.equal(full.status, 200);
  assert.equal(full.ledger.tally.ok, true);
  assert.ok(full.ledger.tally.lots.length > 0);
  const mine = await passbook(drive, priya);
  assert.equal(mine.status, 200);
  assert.deepEqual(Object.keys(mine.ledger.tally).sort(), ['ok', 'through'], 'a volunteer learns only whether it adds up');
  assert.equal(mine.ledger.lines.length, 1);
  assert.ok(mine.ledger.lines[0].moves.every((move) => move.to.startsWith('held:')));
  assert.ok(!JSON.stringify(mine.ledger).includes('Ravi'), 'another volunteer’s run stays hidden');
  const shelter = await passbook(drive, seva);
  assert.equal(shelter.ledger.lines.length, 1);
  assert.ok(!JSON.stringify(shelter.ledger).includes('Asha'));
  assert.equal((await passbook(drive, other.key)).status, 403, 'another drive’s key opens nothing');
  assert.equal((await passbook(drive, null)).status, 403, 'a signed-out caller sees nothing');

  // Holders are worked out before role filtering and sent only to coordinators and demo visitors.
  const coordinatorView = await read(drive.key);
  assert.ok(coordinatorView.stock[0].holders);
  assert.equal((await read(priya)).stock[0].holders, undefined);
  assert.equal((await read(seva)).stock?.[0]?.holders, undefined);
});

test(`a line that cannot be built never stops the change, and the tally then fails openly · ${store.mode}`, async () => {
  const { commitWorkspace } = await import('./commit.mjs');
  const { tally } = await import('./ledger.mjs');
  const id = randomUUID();
  const now = new Date().toISOString();
  const first = storyWorkspace(now);
  assert.equal(await commitWorkspace(store, { id, before: null, after: first, action: { type: 'create' } }), true);
  const odd = { ...structuredClone(first), version: 2, pickups: [{ id: 'p', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 1, status: 'teleported' }] };
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await commitWorkspace(store, { id, before: first, after: odd, action: { id: randomUUID(), type: 'edit-stock' } }), true, 'the change is saved');
  } finally { console.error = quiet; }
  const lines = await store.ledger(id, 2);
  assert.match(lines[1].problem, /unknown pickup status/);
  assert.deepEqual(lines[1].moves, []);
  const saved = await store.get(id);
  saved.pickups = [];
  assert.equal(tally(saved, lines).ok, false);
});

test(`a page that already shows the newest version gets a short answer, and a stale one the whole drive · ${store.mode}`, async () => {
  const drive = await create('story');
  const read = async (known, key) => {
    const result = await api({ method: 'GET', path: `/api/workspaces/${drive.id}`, query: new URLSearchParams(known === undefined ? '' : { known }),
      authorization: key ? 'Bearer ' + key : undefined }, store);
    return { status: result.statusCode, ...JSON.parse(result.body) };
  };
  const first = await read();
  const version = first.workspace.version;
  assert.deepEqual(await read(String(version)), { status: 200, unchanged: true, version });
  for (const stale of [String(version - 1), String(version + 1), 'x', '']) {
    const answer = await read(stale);
    assert.equal(answer.unchanged, undefined, `known=${stale} gets the drive`);
    assert.equal(answer.workspace.version, version);
  }
  const claim = await act(drive, { type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 20, volunteer: 'Priya', pickupBy: soon(30) });
  assert.equal(claim.statusCode, 200, claim.body);
  const after = await read(String(version));
  assert.equal(after.workspace.version, version + 1, 'a change is never hidden behind "unchanged"');

  // A private drive still checks the key before saying anything, even "unchanged".
  const own = await create('empty');
  const privateRead = (known, key) => api({ method: 'GET', path: `/api/workspaces/${own.id}`, query: new URLSearchParams({ known }),
    authorization: key ? 'Bearer ' + key : undefined }, store);
  const fresh = JSON.parse((await privateRead('0', own.key)).body).workspace.version;
  assert.equal((await privateRead(String(fresh))).statusCode, 403);
  assert.equal(JSON.parse((await privateRead(String(fresh), own.key)).body).unchanged, true);
});

test('18 counted out of 20 frees two needs but only an actual find restores stock', async () => {
  const drive = await create('story');
  const stockId = 'lot-blankets', requestId = 'need-seva', targetId = randomUUID();
  assert.equal((await act(drive, { id: targetId, type: 'claim', stockId, requestId, quantity: 20, volunteer: 'Ravi', pickupBy: soon(30) })).statusCode, 200);
  for (const counted of [-1, 1.5, '18', 21]) {
    assert.equal((await act(drive, { type: 'collect', targetId, counted })).statusCode, 400);
  }
  const collect = { id: randomUUID(), type: 'collect', targetId, counted: 18, planVersion: 2 };
  const receipt = await act(drive, collect);
  assert.equal(receipt.statusCode, 200);
  assert.equal((await act(drive, collect)).statusCode, 200);
  const { workspace } = JSON.parse(receipt.body);
  const lot = workspace.stock.find(s => s.id === stockId);
  assert.deepEqual([lot.available, lot.notFound], [0, 2]);
  assert.equal(workspace.requests.find(r => r.id === requestId).remaining, 2);
  assert.deepEqual(lot.holders, { ['road:' + targetId]: 18, notfound: 2 });
  assert.equal(workspace.matches.some(m => m.stockId === stockId), false);
  const edit = { type: 'edit-stock', targetId: stockId, quantity: 20, planVersion: workspace.version };
  assert.equal((await act(drive, { ...edit, quantity: 19 })).statusCode, 409);
  assert.equal((await act(drive, { ...edit, found: 3 })).statusCode, 400);
  assert.equal((await act(drive, { ...edit, found: 1, quantity: 21 })).statusCode, 400);
  const result = await act(drive, { ...edit, found: 2 });
  assert.equal(result.statusCode, 200);
  const restored = JSON.parse(result.body).workspace.stock.find(s => s.id === stockId);
  assert.deepEqual([restored.notFound, restored.available], [0, 2]);
  const { ledger } = await passbook(drive);
  assert.equal(ledger.lines.length, 4);
  assert.equal(ledger.tally.ok, true);
  assert.deepEqual(ledger.lines[2].moves.find(m => m.to === 'notfound'), { stockId, from: 'held:' + targetId, to: 'notfound', units: 2 });
  assert.deepEqual(ledger.lines[3].moves, [{ stockId, from: 'notfound', to: 'shelf', units: 2 }]);
});

test('an empty shelf closes the run without charging the driver or promising the same stock again', async () => {
  const drive = await create('story');
  const stockId = 'lot-blankets', targetId = randomUUID();
  const claim = { type:'claim', stockId, requestId:'need-seva', volunteer:'Priya', pickupBy: soon(30), quantity:20 };
  await act(drive, { ...claim, id:targetId });
  const result = await act(drive, { type:'collect', targetId, counted:0 });
  assert.equal(result.statusCode, 200);
  const { workspace } = JSON.parse(result.body);
  assert.equal(workspace.pickups[0].status, 'released');
  assert.equal(workspace.pickups[0].unaccounted, 0);
  assert.deepEqual(workspace.stock.find(l => l.id === stockId).holders, { notfound:20 });
  assert.equal((await act(drive, { ...claim, quantity:1 })).statusCode, 409);
  assert.equal((await passbook(drive)).ledger.tally.ok, true);
});
