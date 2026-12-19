import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from './api.mjs';
import { makeStore } from './store.mjs';
import { claimsFor, summarise, tap, TAPS } from '../src/storm.mjs';

// The 25 taps against the real API on a file store, with faults put between the browser and the server.
const directory = await mkdtemp(join(tmpdir(), 'warmroute-storm-'));
process.env.WARMROUTE_DATA_DIR = directory;
const previous = process.env.WARMROUTE_STORAGE;
process.env.WARMROUTE_STORAGE = 'file';
const store = makeStore();
if (previous === undefined) delete process.env.WARMROUTE_STORAGE; else process.env.WARMROUTE_STORAGE = previous;
test.after(() => rm(directory, { recursive: true, force: true }));

const noWait = () => Promise.resolve();
const reply = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
// A fetch that hands the request to the API in this process.
const direct = (adapter) => async (url, init) => {
  const result = await api({ method: init.method, path: url, body: init.body }, adapter);
  return reply(result.statusCode, JSON.parse(result.body));
};
async function story(adapter = store) {
  const created = await api({ method: 'POST', path: '/api/workspaces', body: JSON.stringify({ mode: 'story' }) }, adapter);
  return JSON.parse(created.body).id;
}
const pickupBy = () => new Date(Date.now() + 1800000).toISOString();
const promised = async (id) => {
  const { workspace } = JSON.parse((await api({ method: 'GET', path: `/api/workspaces/${id}` }, store)).body);
  return workspace.pickups.filter((p) => p.stockId === 'lot-blankets' && p.status === 'claimed');
};

test('25 taps for 20 blankets: 20 yes, 5 no, each blanket promised once', async () => {
  const id = await story();
  const answers = await Promise.all(claimsFor('lot-blankets', 'need-seva', pickupBy()).map((claim) => tap(id, claim, { fetch: direct(store), wait: noWait })));
  assert.equal(answers.length, TAPS);
  assert.deepEqual(summarise(answers), { accepted: 20, refused: 5, unsent: 0 });
  const held = await promised(id);
  assert.equal(held.reduce((sum, p) => sum + p.quantity, 0), 20);
  assert.equal(new Set(held.map((p) => p.volunteer)).size, 20, 'each blanket to a different volunteer');
});

test('when the server loses its first writes, the taps still end 20 and 5', async () => {
  let losses = 30;
  const lossy = Object.create(store);
  lossy.commit = async (...args) => (losses-- > 0 ? false : store.commit(...args));
  const id = await story();
  const answers = await Promise.all(claimsFor('lot-blankets', 'need-seva', pickupBy()).map((claim) => tap(id, claim, { fetch: direct(lossy), wait: noWait })));
  assert.ok(losses < 0, 'the faults were used');
  assert.deepEqual(summarise(answers), { accepted: 20, refused: 5, unsent: 0 });
  assert.equal((await promised(id)).length, 20);
});

test('429 and 503 before the server: sent again with the same action ID, never counted twice', async () => {
  const id = await story();
  const seen = new Map();
  const flaky = async (url, init) => {
    const { id: actionId } = JSON.parse(init.body);
    const tries = (seen.get(actionId) ?? 0) + 1;
    seen.set(actionId, tries);
    if (tries === 1) return reply(429, { error: 'Too many requests' });
    if (tries === 2) return reply(503, { error: 'Service unavailable' });
    return direct(store)(url, init);
  };
  const answers = await Promise.all(claimsFor('lot-blankets', 'need-seva', pickupBy()).map((claim) => tap(id, claim, { fetch: flaky, wait: noWait })));
  assert.deepEqual(summarise(answers), { accepted: 20, refused: 5, unsent: 0 });
  assert.ok([...seen.values()].every((tries) => tries === 3));
  // The same action ID applied twice would show up here as a 21st promise.
  assert.equal((await promised(id)).reduce((sum, p) => sum + p.quantity, 0), 20);
});

test('a lost answer after the server applied the claim is sent again and still counts once', async () => {
  const id = await story();
  const dropped = new Set();
  const lossy = async (url, init) => {
    const { id: actionId } = JSON.parse(init.body);
    const answer = await direct(store)(url, init);
    if (!dropped.has(actionId)) { dropped.add(actionId); throw new TypeError('Failed to fetch'); }
    return answer;
  };
  const answers = await Promise.all(claimsFor('lot-blankets', 'need-seva', pickupBy()).map((claim) => tap(id, claim, { fetch: lossy, wait: noWait })));
  const { accepted, refused, unsent } = summarise(answers);
  assert.equal(unsent, 0);
  assert.equal(accepted + refused, 25);
  assert.equal(accepted, (await promised(id)).length, 'every yes is one promise, none doubled');
  assert.ok(accepted <= 20);
});

test('a request that was never processed is never reported as refused', async () => {
  const claim = claimsFor('lot-blankets', 'need-seva', pickupBy())[0];
  assert.equal(await tap('x', claim, { fetch: async () => reply(503, {}), wait: noWait }), 'unsent');
  assert.equal(await tap('x', claim, { fetch: async () => { throw new TypeError('offline'); }, wait: noWait }), 'unsent');
  assert.equal(await tap('x', claim, { fetch: async () => reply(409, { retry: true }), wait: noWait }), 'unsent');
  assert.equal(await tap('x', claim, { fetch: async () => reply(400, { error: 'bad' }), wait: noWait }), 'unsent');
  assert.equal(await tap('x', claim, { fetch: async () => reply(409, { error: 'none left' }), wait: noWait }), 'no');
  let calls = 0;
  assert.equal(await tap('x', claim, { fetch: async () => (++calls < 4 ? reply(503, {}) : reply(200, {})), wait: noWait }), 'yes');
});
