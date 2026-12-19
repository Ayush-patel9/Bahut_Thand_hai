/**
 * WarmRoute concurrency, recovery and scale stress runner. Node 22+.
 *
 *   node scripts/stress.mjs [--profile ci|full] [--storage file|extend|both] [--seed 7] [--json report.json]
 *
 * Each storage mode starts its own isolated loopback server and (for `extend`) an in-memory ExtendDB table.
 * Only fresh synthetic private drives are created. Nothing outside the temporary directory is touched and no
 * AWS profile is used. The `ci` profile is small and stable enough for GitHub Actions. `full` is the QA profile.
 * Exit code 1 means at least one invariant failed. Latency numbers are reported but never asserted.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { startLocalDatabase } from './local-database.mjs';
import { createWorkspaceTable } from './create-table.mjs';
import { capacityReport } from './stress-capacity.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
  value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1] && !all[index + 1].startsWith('--') ? all[index + 1] : 'true']] : pairs, []));
const profileName = args.profile ?? 'ci';
const seed = Number(args.seed ?? 7);
const PROFILES = {
  ci: { bundle: 30, pool: 24, poolStock: 10, churnWorkers: 4, churnOps: 60, aborts: 16, growth: [0, 15, 30], contention: 14, sizes: 'small' },
  full: { bundle: 100, pool: 100, poolStock: 40, churnWorkers: 8, churnOps: 400, aborts: 50, growth: [0, 15, 30, 45, 60], contention: 50, sizes: 'full' },
};
const P = PROFILES[profileName];
if (!P) throw new Error('Unknown profile ' + profileName);

// ---------------------------------------------------------------- helpers
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const future = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
function rng(start) {
  let state = start >>> 0;
  return (n) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % n; };
}
const percentile = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
const round = (value) => value === null ? null : Math.round(value * 10) / 10;

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { n: sorted.length, p50: round(percentile(sorted, .5)), p95: round(percentile(sorted, .95)), p99: round(percentile(sorted, .99)), max: round(sorted.at(-1) ?? null) };
}

class Run {
  constructor(storage, origin) {
    this.storage = storage;
    this.origin = origin;
    this.checks = [];
    this.scenarios = [];
    this.latency = new Map();
    this.statuses = new Map();
    this.current = '';
  }
  check(ok, message, detail) {
    this.checks.push({ scenario: this.current, ok: Boolean(ok), message, ...(detail !== undefined && { detail }) });
    if (!ok) console.error(`  FAIL [${this.storage}] ${this.current}: ${message}`, detail === undefined ? '' : JSON.stringify(detail));
  }
  note(label, ms, status) {
    const key = this.current + ' · ' + label;
    if (!this.latency.has(key)) this.latency.set(key, []);
    this.latency.get(key).push(ms);
    const row = this.statuses.get(key) ?? {};
    row[status] = (row[status] ?? 0) + 1;
    this.statuses.set(key, row);
    if (status >= 500 || status === 0) this.check(false, 'unexpected ' + status + ' for ' + label);
  }
  async scenario(name, body) {
    this.current = name;
    const started = performance.now();
    const before = this.checks.length;
    let metrics = {};
    try {
      metrics = (await body()) ?? {};
    } catch (error) {
      this.check(false, 'scenario threw: ' + error.message);
    }
    const mine = this.checks.slice(before);
    const row = { name, ok: mine.every((c) => c.ok), checks: mine.length, ms: Math.round(performance.now() - started), metrics };
    this.scenarios.push(row);
    console.log(`  ${row.ok ? 'PASS' : 'FAIL'} ${name} (${row.checks} checks, ${row.ms} ms)`);
  }
}

class Drive {
  constructor(run, id, key) { Object.assign(this, { run, id, key }); }
  static async create(run) {
    const res = await fetch(run.origin + '/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'empty' }) });
    const { id, key } = await res.json();
    return new Drive(run, id, key);
  }
  async raw(method, path, { token, body, headers, signal } = {}) {
    const started = performance.now();
    let response;
    try {
      response = await fetch(this.run.origin + path, { method, signal, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: 'Bearer ' + token }), ...headers },
        ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    } catch (error) {
      if (error.name === 'AbortError') return { status: 0, aborted: true };
      throw error;
    }
    const json = await response.json().catch(() => ({}));
    return { status: response.status, ms: performance.now() - started, ...json };
  }
  async read(token = this.key, label = 'read') {
    const result = await this.raw('GET', '/api/workspaces/' + this.id, { token });
    this.run.note(label, result.ms, result.status);
    return result;
  }
  async act(token, type, fields = {}, { id = randomUUID(), version, label = type, signal } = {}) {
    const planVersion = version ?? (await this.read(token, 'plan-read')).workspace?.version;
    const result = await this.raw('POST', `/api/workspaces/${this.id}/actions`, { token, signal, body: { id, type, planVersion, ...fields } });
    if (!result.aborted) this.run.note(label, result.ms, result.status);
    return result;
  }
  async invite(role, scope) {
    const token = randomUUID();
    const result = await this.act(this.key, 'invite', { key: token, inviteRole: role, scope }, { label: 'invite', version: 1 });
    if (result.status !== 200) throw new Error('invite failed: ' + result.error);
    return token;
  }
  async view(token = this.key) { return (await this.read(token, 'check-read')).workspace; }
}

// Invariants that must hold after every settled state of a drive, whatever raced.
function invariants(run, w, where) {
  const bad = (message, detail) => run.check(false, `${where}: ${message}`, detail);
  const ids = new Set();
  for (const p of w.pickups) {
    if (ids.has(p.id)) bad('duplicate pickup ID', p.id);
    ids.add(p.id);
    if (['delivered', 'return_due', 'returned_to_source'].includes(p.status)) {
      const received = p.status === 'delivered' ? p.received ?? p.quantity : 0;
      if (received + (p.returned ?? 0) + p.unaccounted !== p.quantity) bad('units not conserved on pickup', { id: p.id, p });
    }
  }
  for (const s of w.stock) {
    const used = w.pickups.filter((p) => p.stockId === s.id && p.status !== 'released').reduce((n, p) => n + p.quantity - (p.returned ?? 0), 0);
    if (s.available < 0) bad('stock oversold', { id: s.id, available: s.available });
    if (s.available > s.quantity) bad('stock above its logged total', { id: s.id });
    if (s.available !== s.quantity - used) bad('stock arithmetic drift', { id: s.id, available: s.available, expected: s.quantity - used });
  }
  for (const r of w.requests) {
    const held = w.pickups.filter((p) => p.requestId === r.id && ['claimed', 'open'].includes(p.status)).reduce((n, p) => n + p.quantity, 0);
    if (!r.excess && r.delivered + held > r.quantity) bad('request over-committed', { id: r.id, delivered: r.delivered, held, quantity: r.quantity });
    if (r.remaining < 0) bad('negative remaining demand', r.id);
  }
  const eventIds = w.activity.map((e) => e.id);
  if (new Set(eventIds).size !== eventIds.length) bad('duplicate activity event');
}

const standardDrive = async (run, { stock, request, volunteers = 0, shelters = 1 }) => {
  const drive = await Drive.create(run);
  const stockId = randomUUID();
  const requestId = randomUUID();
  const row = { area: 'North', item: 'Blankets' };
  await drive.act(drive.key, 'add-stock', { ...row, id: stockId, name: 'Depot', quantity: stock, inspected: true }, { version: 1 });
  await drive.act(drive.key, 'add-request', { ...row, id: requestId, name: 'Shelter', quantity: request, priority: 'Urgent', neededBy: future(240) }, { version: 1 });
  const shelter = [];
  for (let i = 0; i < shelters; i++) shelter.push(await drive.invite('shelter', requestId));
  const drivers = [];
  for (let i = 0; i < volunteers; i++) drivers.push(await drive.invite('volunteer'));
  return { drive, stockId, requestId, shelter, drivers, claim: (quantity, capacity = quantity) => ({ stockId, requestId, quantity, capacity, pickupBy: future(30) }) };
};

// A volunteer that behaves like the app: re-read, ask for what is on offer, back off, stop when nothing is left.
async function persistentClaim(drive, token, setup, want, index, rand, limit = 400) {
  let conflicts = 0;
  for (let round = 1; round <= limit; round++) {
    const { workspace } = await drive.read(token, 'claim-read');
    const offer = workspace.matches.find((m) => m.stockId === setup.stockId && m.requestId === setup.requestId)?.quantity ?? 0;
    if (!offer) return { outcome: 'exhausted', rounds: round, conflicts, claimed: 0 };
    const quantity = Math.min(want, offer);
    const result = await drive.act(token, 'claim', { ...setup.claim(quantity), volunteer: 'V' + index }, { version: workspace.version, label: 'claim' });
    if (result.status === 200) return { outcome: 'claimed', rounds: round, conflicts, claimed: quantity };
    if (result.status !== 409) return { outcome: 'error:' + result.status, rounds: round, conflicts, claimed: 0 };
    conflicts++;
    await sleep(rand(8) * Math.min(round, 6));
  }
  return { outcome: 'gave-up', rounds: limit, conflicts, claimed: 0 };
}

// ---------------------------------------------------------------- scenarios
async function bundleRace(run) {
  const setup = await standardDrive(run, { stock: 40, request: 40, volunteers: P.bundle });
  const { drive } = setup;
  const version = (await drive.view()).version;
  const started = performance.now();
  const results = await Promise.all(setup.drivers.map((token, i) => drive.act(token, 'claim', { ...setup.claim(40), volunteer: 'V' + i }, { version, label: 'bundle-claim' })));
  const wins = results.filter((r) => r.status === 200).length;
  run.check(wins === 1, `exactly one of ${P.bundle} volunteers reserves the indivisible bundle`, { wins });
  run.check(results.every((r) => [200, 409].includes(r.status)), 'every loser receives a clean 409', results.map((r) => r.status).filter((s) => ![200, 409].includes(s)));
  const w = await drive.view();
  run.check(w.pickups.length === 1 && w.pickups[0].quantity === 40, 'one pickup of 40 persisted');
  run.check(w.stock[0].available === 0 && w.requests[0].reserved === 40, 'stock fully held once');
  invariants(run, w, 'bundle');

  // Same race, but every volunteer re-reads first (fresh plan version, so only the domain rule decides).
  const second = await standardDrive(run, { stock: 40, request: 40, volunteers: P.bundle });
  const fresh = await Promise.all(second.drivers.map(async (token, i) => {
    const { workspace } = await second.drive.read(token);
    return second.drive.act(token, 'claim', { ...second.claim(40), volunteer: 'V' + i }, { version: workspace.version, label: 'bundle-claim-fresh' });
  }));
  run.check(fresh.filter((r) => r.status === 200).length === 1, 'one winner when each volunteer reads just before claiming');
  invariants(run, await second.drive.view(), 'bundle-fresh');
  return { volunteers: P.bundle, winners: wins, ms: Math.round(performance.now() - started) };
}

async function partialPool(run) {
  const results = {};
  for (const [label, want, stock] of [['1-unit claims', 1, P.poolStock], ['5-unit claims', 5, P.poolStock + 2]]) {
    const setup = await standardDrive(run, { stock, request: Math.max(stock + 20, 60), volunteers: P.pool });
    const rand = rng(seed + want);
    const started = performance.now();
    const outcomes = await Promise.all(setup.drivers.map((token, i) => persistentClaim(setup.drive, token, setup, want, i, rand)));
    const claimed = outcomes.reduce((n, o) => n + o.claimed, 0);
    const w = await setup.drive.view();
    run.check(claimed === stock, `${label}: units claimed equal the stock pool (${stock}) exactly`, { claimed });
    run.check(w.stock[0].available === 0, `${label}: stock is fully reserved, never oversold`, w.stock[0].available);
    run.check(outcomes.every((o) => ['claimed', 'exhausted'].includes(o.outcome)), `${label}: every volunteer ends with a claim or a clear sold-out answer`,
      outcomes.filter((o) => !['claimed', 'exhausted'].includes(o.outcome)).slice(0, 3));
    invariants(run, w, 'pool ' + label);
    results[label] = { volunteers: P.pool, stock, claimed, winners: outcomes.filter((o) => o.claimed).length, totalConflicts: outcomes.reduce((n, o) => n + o.conflicts, 0),
      maxRounds: Math.max(...outcomes.map((o) => o.rounds)), ms: Math.round(performance.now() - started) };
  }
  return results;
}

async function editRaces(run) {
  const setup = await standardDrive(run, { stock: 60, request: 60, volunteers: 12 });
  const { drive } = setup;
  const rand = rng(seed + 11);
  const claims = Promise.all(setup.drivers.map((token, i) => persistentClaim(drive, token, setup, 5, i, rand)));
  const edit = async (token, type, fields) => {
    for (let i = 0; i < 30; i++) {
      const w = (await drive.read(token, 'edit-read')).workspace;
      const result = await drive.act(token, type, fields(w), { version: w.version, label: type });
      if (result.status !== 409) return result.status;
      await sleep(rand(10));
    }
    return 'gave-up';
  };
  const editors = Promise.all([
    edit(setup.shelter[0], 'edit-request', () => ({ targetId: setup.requestId, quantity: 45, priority: 'Urgent' })).then(() => edit(setup.shelter[0], 'edit-request', () => ({ targetId: setup.requestId, quantity: 30, priority: 'Urgent' }))),
    edit(drive.key, 'edit-stock', () => ({ targetId: setup.stockId, quantity: 50 })),
    edit(drive.key, 'add-stock', () => ({ id: randomUUID(), name: 'Late lot', area: 'North', item: 'Blankets', quantity: 10, inspected: true })),
  ]);
  const [outcomes, editStatuses] = await Promise.all([claims, editors]);
  const w = await drive.view();
  invariants(run, w, 'edit race');
  const request = w.requests[0];
  run.check(request.quantity === 30, 'the shelter reduction to 30 was applied', request.quantity);
  run.check(request.delivered + request.reserved <= 30, 'claims never exceed the reduced request', { reserved: request.reserved });
  run.check(outcomes.every((o) => !o.outcome.startsWith('error') && o.outcome !== 'gave-up'), 'claimants end cleanly', outcomes.filter((o) => !['claimed', 'exhausted'].includes(o.outcome)).slice(0, 3));
  return { reservedAfterReduction: request.reserved, claimants: outcomes.filter((o) => o.claimed).length, editStatuses };
}

async function lifecycle(run) {
  const setup = await standardDrive(run, { stock: 60, request: 60, volunteers: 6, shelters: 2 });
  const { drive } = setup;
  const [v1, v2, v3, v4, v5, v6] = setup.drivers;
  const [shelter] = setup.shelter;
  const stockNow = async () => (await drive.view()).stock[0];
  const codeFor = async (token, pickupId) => (await drive.view(token)).pickups.find((p) => p.id === pickupId).handoff;
  const claim = async (token, quantity, extra = {}) => {
    const w = await drive.view(token);
    return drive.act(token, 'claim', { ...setup.claim(quantity), volunteer: 'V', ...extra }, { version: w.version, label: 'lifecycle-claim' });
  };

  // 1. Expiry releases a reservation once, however many readers arrive together.
  const short = await claim(v1, 10, { pickupBy: new Date(Date.now() + 2200).toISOString() });
  run.check(short.status === 200, 'short-lived reservation accepted');
  const shortId = short.workspace.pickups[0].id;
  run.check((await stockNow()).available === 50, '10 held while the reservation is live');
  await sleep(2600);
  await Promise.all(Array.from({ length: 20 }, () => drive.read(setup.drivers[Math.floor(Math.random() * 6)])));
  const afterExpiry = await drive.view();
  run.check(afterExpiry.stock[0].available === 60, 'expiry restored all 10 units exactly once', afterExpiry.stock[0].available);
  run.check(afterExpiry.activity.filter((e) => e.kind === 'expire').length === 1, 'one expire event despite 20 concurrent readers');
  run.check((await drive.act(v1, 'collect', { targetId: shortId }, { label: 'late-collect' })).status === 409, 'collecting an expired reservation is refused');

  // 2. Reassignment: a cancelled volunteer's bundle is raced by everyone else.
  const held = await claim(v1, 20);
  const heldId = held.workspace.pickups[0].id;
  run.check((await drive.act(v2, 'release', { targetId: heldId }, { label: 'foreign-release' })).status === 403, 'another volunteer cannot release the pickup');
  run.check((await drive.act(v1, 'release', { targetId: heldId })).status === 200, 'owner releases the pickup');
  const version = (await drive.view()).version;
  const rerace = await Promise.all([v2, v3, v4, v5, v6].map((token) => drive.act(token, 'claim', { ...setup.claim(60), volunteer: 'R' }, { version, label: 'reassign-claim' })));
  run.check(rerace.filter((r) => r.status === 200).length === 1, 'exactly one volunteer takes the released stock');
  const winnerToken = [v2, v3, v4, v5, v6][rerace.findIndex((r) => r.status === 200)];
  const winnerPickup = rerace.find((r) => r.status === 200).workspace.pickups[0].id;
  invariants(run, await drive.view(), 'reassignment');

  // 3. Collect, then a shelter reduction after collection forces a reroute that comes back as a return.
  run.check((await drive.act(winnerToken, 'collect', { targetId: winnerPickup })).status === 200, 'winner collects');
  const edited = await drive.act(shelter, 'edit-request', { targetId: setup.requestId, quantity: 0, priority: 'Urgent' });
  run.check(edited.status === 200, 'shelter cancels its request after collection');
  const proposed = await drive.act(drive.key, 'revise-run', { targetId: winnerPickup, sourceTotal: 0, toRequestId: null, confirmed: true });
  run.check(proposed.status === 200, 'coordinator proposes the return');
  const proposalId = proposed.workspace.pickups.find((p) => p.id === winnerPickup).proposal.id;
  const accepted = await drive.act(winnerToken, 'accept-plan', { targetId: winnerPickup, proposalId });
  run.check(accepted.status === 200, 'driver accepts the return');
  const leg = accepted.workspace.pickups.find((p) => p.status === 'return_due');
  run.check(Boolean(leg) && leg.quantity === 60, 'a return_due leg holds all 60');
  run.check((await stockNow()).available === 0, 'stock stays committed until it physically returns');
  const returnId = randomUUID();
  const returns = await Promise.all([returnId, returnId, returnId].map((id) => drive.act(drive.key, 'return-items', { targetId: leg.id, totalReturned: 25 }, { id, version: 0, label: 'return-retry' })));
  run.check(returns.every((r) => r.status === 200), 'three retries of the same return all answer 200', returns.map((r) => r.status));
  run.check((await stockNow()).available === 25, 'the retried return credited 25 once', (await stockNow()).available);
  run.check((await drive.act(drive.key, 'return-items', { targetId: leg.id, totalReturned: 61 }, { version: 0 })).status === 409, 'over-return is refused');
  run.check((await drive.act(drive.key, 'return-items', { targetId: leg.id, totalReturned: 60 }, { version: 0 })).status === 200, 'final return accepted');
  const returned = await drive.view();
  run.check(returned.stock[0].available === 60, 'all 60 are back in stock', returned.stock[0].available);
  run.check(returned.pickups.find((p) => p.id === leg.id).status === 'returned_to_source', 'return leg closes');
  invariants(run, returned, 'cancellation after collection');

  // 4. Partial delivery with concurrent identical receipts, a conflicting receipt and cumulative returns.
  await drive.act(shelter, 'edit-request', { targetId: setup.requestId, quantity: 60, priority: 'Urgent' });
  const trip = await claim(v6, 12);
  const tripId = trip.workspace.pickups[0].id;
  await drive.act(v6, 'collect', { targetId: tripId });
  const handoff = await codeFor(v6, tripId);
  const receiptId = randomUUID();
  const receipts = await Promise.all([1, 2, 3, 4].map(() => drive.act(shelter, 'deliver', { targetId: tripId, received: 8, handoff }, { id: receiptId, label: 'receipt-retry' })));
  run.check(receipts.every((r) => r.status === 200), 'four identical receipt retries all answer 200', receipts.map((r) => r.status));
  const conflicting = await Promise.all([9, 10].map((received) => drive.act(shelter, 'deliver', { targetId: tripId, received, handoff }, { label: 'receipt-conflict' })));
  run.check(conflicting.every((r) => [403, 409].includes(r.status)), 'a later receipt with a different count is refused (the driver code is spent)', conflicting.map((r) => r.status));
  let w = await drive.view();
  const partial = w.pickups.find((p) => p.id === tripId);
  run.check(partial.received === 8 && partial.unaccounted === 4, 'partial delivery recorded once: 8 received, 4 unaccounted');
  run.check(w.requests[0].remaining === 60 - 8, 'the shelter still needs the 4 missing units', w.requests[0].remaining);
  const [ra, rb] = await Promise.all([1, 1].map((totalReturned) => drive.act(drive.key, 'return-items', { targetId: tripId, totalReturned }, { version: 0, label: 'return-race' })));
  run.check(ra.status === 200 && rb.status === 200, 'duplicate cumulative returns both succeed');
  w = await drive.view();
  run.check(w.pickups.find((p) => p.id === tripId).unaccounted === 3, 'only one unit credited by the duplicate returns');
  invariants(run, w, 'partial delivery');
  return { tripUnaccounted: 3 };
}

async function churn(run) {
  const setup = await standardDrive(run, { stock: 120, request: 120, volunteers: P.churnWorkers, shelters: 2 });
  const { drive } = setup;
  const second = randomUUID();
  await drive.act(drive.key, 'add-request', { id: second, name: 'Second shelter', area: 'North', item: 'Blankets', quantity: 60, priority: 'High', neededBy: future(240) }, { version: 1 });
  const secondShelter = await drive.invite('shelter', second);
  const shelters = [[setup.shelter[0], setup.requestId], [secondShelter, second]];
  const perWorker = Math.ceil(P.churnOps / P.churnWorkers);
  const tally = {};
  const bump = (key) => { tally[key] = (tally[key] ?? 0) + 1; };
  const watch = { stop: false, reads: 0 };
  const poller = (async () => {
    while (!watch.stop) {
      const w = await drive.view();
      watch.reads++;
      invariants(run, w, 'live read ' + watch.reads);
      await sleep(40);
    }
  })();
  await Promise.all(setup.drivers.map(async (token, index) => {
    const rand = rng(seed * 31 + index);
    for (let op = 0; op < perWorker; op++) {
      const mine = await drive.view(token);
      const pickups = mine.pickups.filter((p) => p.owner === mine.member.actor);
      const kind = rand(8);
      let result;
      if (kind <= 2 && !pickups.some((p) => ['claimed', 'in_transit'].includes(p.status))) {
        const match = mine.matches[rand(Math.max(1, mine.matches.length))];
        if (!match) continue;
        const quantity = Math.max(1, Math.min(match.quantity, 1 + rand(8)));
        result = await drive.act(token, 'claim', { stockId: match.stockId, requestId: match.requestId, quantity, capacity: 8, pickupBy: future(30), volunteer: 'W' + index }, { version: mine.version, label: 'churn-claim' });
      } else if (kind === 3) {
        const target = pickups.find((p) => p.status === 'claimed');
        if (target) result = await drive.act(token, 'collect', { targetId: target.id }, { label: 'churn-collect' });
      } else if (kind === 4) {
        const target = pickups.find((p) => p.status === 'claimed');
        if (target) result = await drive.act(token, 'release', { targetId: target.id }, { label: 'churn-release' });
      } else if (kind === 5) {
        const target = pickups.find((p) => p.status === 'in_transit');
        if (target) {
          const [shelterToken] = shelters.find(([, requestId]) => requestId === target.requestId);
          result = await drive.act(shelterToken, 'deliver', { targetId: target.id, received: rand(target.quantity + 1), handoff: target.handoff }, { label: 'churn-deliver' });
        }
      } else if (kind === 6) {
        const w = await drive.view();
        const target = w.pickups.find((p) => p.unaccounted > 0);
        if (target) result = await drive.act(drive.key, 'return-items', { targetId: target.id, totalReturned: (target.returned ?? 0) + 1 + rand(target.unaccounted) }, { version: w.version, label: 'churn-return' });
      } else if (kind === 7) {
        const w = await drive.view();
        const [shelterToken, requestId] = shelters[rand(2)];
        const row = w.requests.find((r) => r.id === requestId);
        const floor = Math.max(row.delivered + row.reserved, 1);
        result = await drive.act(shelterToken, 'edit-request', { targetId: requestId, quantity: floor + rand(60), priority: 'Urgent' }, { version: w.version, label: 'churn-edit' });
      }
      if (result) bump(result.status);
      await sleep(rand(6));
    }
  }));
  watch.stop = true;
  await poller;
  const w = await drive.view();
  invariants(run, w, 'churn final');
  run.check(Object.keys(tally).every((status) => ['200', '400', '403', '409'].includes(status)), 'churn produced only 200, 400, 403 and 409', tally);
  run.check((tally[200] ?? 0) >= Math.floor(P.churnOps / 12), 'churn made real progress', tally);
  return { operations: Object.values(tally).reduce((n, v) => n + v, 0), statuses: tally, invariantReads: watch.reads };
}

async function interruptedWrites(run) {
  const setup = await standardDrive(run, { stock: 10, request: 10, volunteers: 1 });
  const { drive } = setup;
  const rand = rng(seed + 99);
  const ids = Array.from({ length: P.aborts }, () => randomUUID());
  // Each client drops the connection a few milliseconds after sending, reconnects and resends the same action.
  await Promise.all(ids.map(async (id, i) => {
    const fields = { id, name: 'Lot ' + i, area: 'North', item: 'Blankets', quantity: 5, inspected: true };
    const controller = new AbortController();
    const first = drive.act(drive.key, 'add-stock', fields, { id, version: 1, label: 'interrupted-write', signal: controller.signal });
    setTimeout(() => controller.abort(), rand(5));
    await first;
    await sleep(rand(20));
    for (let attempt = 0; attempt < 6; attempt++) {
      const retry = await drive.act(drive.key, 'add-stock', fields, { id, version: 1, label: 'reconnect-retry' });
      if (retry.status === 200) return;
      await sleep(10 * (attempt + 1));
    }
  }));
  const w = await drive.view();
  const lots = w.stock.filter((s) => ids.includes(s.id));
  run.check(lots.length === ids.length, `all ${ids.length} interrupted writes are present exactly once`, { present: lots.length });
  run.check(new Set(lots.map((s) => s.id)).size === lots.length, 'no duplicated lot');
  const events = w.activity.filter((e) => ids.includes(e.id));
  run.check(events.length === new Set(events.map((e) => e.id)).size, 'no duplicated activity event');
  invariants(run, w, 'interrupted writes');

  // A claim cut off mid-flight and retried reserves once.
  const token = setup.drivers[0];
  const claimId = randomUUID();
  const body = { ...setup.claim(10), volunteer: 'Retry', id: claimId };
  const view = (await drive.view(token)).version;
  const controller = new AbortController();
  const attempt = drive.act(token, 'claim', body, { id: claimId, version: view, signal: controller.signal });
  setTimeout(() => controller.abort(), 1);
  await attempt;
  const retries = await Promise.all([0, 1, 2].map(async () => {
    const current = (await drive.view(token)).version;
    return drive.act(token, 'claim', body, { id: claimId, version: current, label: 'claim-reconnect' });
  }));
  const after = await drive.view();
  run.check(after.pickups.filter((p) => p.id === claimId).length === 1, 'a cut-off claim leaves exactly one pickup', retries.map((r) => r.status));
  run.check(after.stock.find((s) => s.id === setup.stockId).available === 0, 'and holds the stock exactly once');
  invariants(run, after, 'interrupted claim');
  return { aborted: ids.length };
}

async function accessMatrix(run) {
  const a = await standardDrive(run, { stock: 40, request: 40, volunteers: 2, shelters: 1 });
  const b = await standardDrive(run, { stock: 40, request: 40, volunteers: 1, shelters: 1 });
  const otherRequest = randomUUID();
  await a.drive.act(a.drive.key, 'add-request', { id: otherRequest, name: 'Other', area: 'East', item: 'Blankets', quantity: 5, priority: 'Normal' }, { version: 1 });
  const [va1, va2] = a.drivers;
  const claim = await a.drive.act(va1, 'claim', { ...a.claim(10), volunteer: 'Owner' });
  const pickupId = claim.workspace.pickups[0].id;
  const base = `/api/workspaces/${a.drive.id}`;
  const expect = async (label, status, request) => {
    const result = await request;
    run.check(result.status === status, `${label} → ${status}`, { got: result.status, error: result.error });
  };
  const post = (token, body, path = '/actions') => a.drive.raw('POST', base + path, { token, body });
  const action = (token, type, fields) => a.drive.act(token, type, fields, { version: undefined, label: 'access-' + type });
  await expect('coordinator reads own drive', 200, a.drive.raw('GET', base, { token: a.drive.key }));
  await expect('shelter reads own drive', 200, a.drive.raw('GET', base, { token: a.shelter[0] }));
  await expect('other drive coordinator cannot read', 403, a.drive.raw('GET', base, { token: b.drive.key }));
  await expect('other drive volunteer cannot read', 403, a.drive.raw('GET', base, { token: b.drivers[0] }));
  await expect('anonymous read refused', 403, a.drive.raw('GET', base));
  await expect('forged token refused', 403, a.drive.raw('GET', base, { token: randomUUID() }));
  await expect('other drive coordinator cannot add stock', 403, post(b.drive.key, { id: randomUUID(), type: 'add-stock', planVersion: 1, name: 'x', area: 'x', item: 'Blankets', quantity: 1, inspected: true }));
  await expect('volunteer cannot add stock', 403, action(va1, 'add-stock', { id: randomUUID(), name: 'x', area: 'x', item: 'Blankets', quantity: 1, inspected: true }));
  await expect('volunteer cannot edit a request', 403, action(va1, 'edit-request', { targetId: a.requestId, quantity: 1, priority: 'Normal' }));
  await expect('volunteer cannot invite', 403, action(va1, 'invite', { key: randomUUID(), inviteRole: 'volunteer' }));
  await expect('volunteer cannot record receipt', 403, action(va1, 'deliver', { targetId: pickupId, received: 10, handoff: 'a'.repeat(12) }));
  await expect('volunteer cannot return items', 403, action(va1, 'return-items', { targetId: pickupId, totalReturned: 1 }));
  await expect('second volunteer cannot collect a foreign pickup', 403, action(va2, 'collect', { targetId: pickupId }));
  await expect('second volunteer cannot release a foreign pickup', 403, action(va2, 'release', { targetId: pickupId }));
  await expect('shelter cannot claim', 403, action(a.shelter[0], 'claim', { ...a.claim(5), volunteer: 'S' }));
  await expect('shelter cannot add stock', 403, action(a.shelter[0], 'add-stock', { id: randomUUID(), name: 'x', area: 'x', item: 'Blankets', quantity: 1, inspected: true }));
  await expect('shelter cannot invite', 403, action(a.shelter[0], 'invite', { key: randomUUID(), inviteRole: 'volunteer' }));
  await expect('shelter cannot edit another shelter’s request', 403, action(a.shelter[0], 'edit-request', { targetId: otherRequest, quantity: 1, priority: 'Normal' }));
  await expect('shelter cannot confirm receipt of another shelter’s pickup (wrong code)', 403, action(a.shelter[0], 'deliver', { targetId: pickupId, received: 10, handoff: 'b'.repeat(12) }));
  await expect('nobody can fire the system expire action', 403, action(a.drive.key, 'expire', { targetId: pickupId }));
  await expect('coordinator reads own analytics', 200, post(a.drive.key, {}, '/analytics'));
  await expect('volunteer cannot read analytics', 403, post(va1, {}, '/analytics'));
  await expect('shelter cannot read analytics', 403, post(a.shelter[0], {}, '/analytics'));
  await expect('other drive coordinator cannot read analytics', 403, post(b.drive.key, {}, '/analytics'));
  await expect('anonymous analytics refused', 403, a.drive.raw('POST', base + '/analytics', { body: {} }));
  await expect('malformed analytics range 400', 400, post(a.drive.key, { from: '2026-12-10', to: '2026-12-01' }, '/analytics'));
  const shelterView = await a.drive.view(a.shelter[0]);
  run.check(shelterView.pickups.every((p) => !p.handoff), 'driver handoff codes are hidden from shelters');
  const otherDriver = await a.drive.view(va2);
  run.check(otherDriver.pickups.every((p) => !p.handoff), 'driver handoff codes are hidden from other volunteers');
  run.check((await a.drive.view(va1)).pickups.find((p) => p.id === pickupId).handoff === undefined, 'a claimed (not collected) pickup has no code yet') ;
  await expect('unknown drive 404', 404, a.drive.raw('GET', '/api/workspaces/' + randomUUID(), { token: a.drive.key }));
  await expect('malformed drive id 404', 404, a.drive.raw('GET', '/api/workspaces/not-a-uuid', { token: a.drive.key }));
  await expect('GET on actions 405', 405, a.drive.raw('GET', base + '/actions', { token: a.drive.key }));
  await expect('oversized body 413', 413, post(a.drive.key, 'x'.repeat(13000)));
  await expect('text/plain 415', 415, a.drive.raw('POST', base + '/actions', { token: a.drive.key, body: '{}', headers: { 'content-type': 'text/plain' } }));
  await expect('missing action id 400', 400, post(a.drive.key, { type: 'add-stock' }));
  await expect('unknown action refused', 403, post(a.drive.key, { id: randomUUID(), type: 'drop-table' }));
  invariants(run, await a.drive.view(), 'access matrix a');
  invariants(run, await b.drive.view(), 'access matrix b');
  return { assertions: run.checks.filter((c) => c.scenario === 'access matrix').length };
}

async function contention(run) {
  // Unguarded writes (no plan-version gate) all race on the one stored version. The deployed API Gateway stage
  // allows a burst of 20 requests (template.yaml), so up to 20-way concurrency must never reject a valid write.
  const levels = {};
  for (const level of [...new Set([10, 20, P.contention])].sort((a, b) => a - b)) {
    const drive = await Drive.create(run);
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: level }, (_, i) =>
      drive.act(drive.key, 'add-stock', { id: randomUUID(), name: 'Lot ' + i, area: 'North', item: 'Blankets', quantity: 5, inspected: true }, { version: 1, label: `contended-write x${level}` })));
    const ok = results.filter((r) => r.status === 200).length;
    const busy = results.filter((r) => r.status === 409 && /another update/i.test(r.error ?? '')).length;
    const w = await drive.view();
    run.check(w.stock.length === ok, `${level}-way: stored lots equal acknowledged writes (no lost or phantom write)`, { stored: w.stock.length, acknowledged: ok });
    run.check(results.every((r) => [200, 409].includes(r.status)), `${level}-way: only 200 and 409 returned`);
    if (level <= 20) run.check(busy === 0, `${level}-way: no valid write is rejected as "another update arrived first"`, { ok, busy });
    invariants(run, w, 'contention ' + level);
    levels[level] = { acknowledged: ok, busyRejections: busy, ms: Math.round(performance.now() - started) };
  }
  return levels;
}

async function growth(run) {
  const drive = await Drive.create(run);
  const rows = [];
  let stocks = 0;
  let requests = 0;
  const writes = [];
  const reads = [];
  for (const size of P.growth) {
    while (stocks < size) {
      const t = performance.now();
      const r = await drive.act(drive.key, 'add-stock', { id: randomUUID(), name: 'Lot ' + stocks, area: ['North', 'East', 'South'][stocks % 3], item: ['Blankets', 'Sweaters', 'Winter kits'][stocks % 3], quantity: 40, inspected: true }, { version: 1, label: 'grow-add-stock' });
      run.check(r.status === 200, 'add stock while growing', r.error);
      writes.push(performance.now() - t);
      stocks++;
      const q = await drive.act(drive.key, 'add-request', { id: randomUUID(), name: 'Shelter ' + requests, area: ['North', 'East', 'South'][requests % 3], item: ['Blankets', 'Sweaters', 'Winter kits'][requests % 3], quantity: 30, priority: ['Urgent', 'High', 'Normal'][requests % 3], neededBy: future(300) }, { version: 1, label: 'grow-add-request' });
      run.check(q.status === 200, 'add request while growing', q.error);
      requests++;
    }
    const bucketReads = [];
    let bytes = 0;
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      const res = await fetch(`${run.origin}/api/workspaces/${drive.id}`, { headers: { authorization: 'Bearer ' + drive.key } });
      const text = await res.text();
      bucketReads.push(performance.now() - t);
      bytes = Buffer.byteLength(text);
    }
    reads.push(...bucketReads);
    rows.push({ entriesPerRegister: size, viewBytes: bytes, read: summarize(bucketReads) });
  }
  invariants(run, await drive.view(), 'growth');
  return { rows, writeLatency: summarize(writes) };
}

// ---------------------------------------------------------------- orchestration
async function runStorage(storage) {
  const directory = await mkdtemp(join(tmpdir(), 'warmroute-stress-'));
  let database;
  let server;
  try {
    const environment = { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: directory, PORT: '0' };
    if (storage === 'extend') {
      database = await startLocalDatabase({ memory: true });
      Object.assign(environment, database.environment);
      Object.assign(process.env, database.environment);
      await createWorkspaceTable();
    }
    server = spawn(process.execPath, ['server/http.mjs'], { env: environment, stdio: ['ignore', 'pipe', 'inherit'] });
    const [line] = await once(server.stdout, 'data');
    const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const run = new Run(storage, origin);
    console.log(`\n== ${storage} storage · ${profileName} profile · ${origin}`);
    for (const [name, body] of [
      ['bundle race', bundleRace], ['partial pool', partialPool], ['edit races', editRaces], ['lifecycle', lifecycle],
      ['randomised churn', churn], ['interrupted writes', interruptedWrites], ['access matrix', accessMatrix],
      ['write contention', contention], ['inventory growth', growth],
    ]) await run.scenario(name, () => body(run));
    return {
      storage, scenarios: run.scenarios, failed: run.checks.filter((c) => !c.ok).slice(0, 25), checks: run.checks.length,
      latencyMs: Object.fromEntries([...run.latency].map(([key, samples]) => [key, { ...summarize(samples), statuses: run.statuses.get(key) }])),
    };
  } finally {
    server?.kill();
    await database?.stop();
    await rm(directory, { recursive: true, force: true });
  }
}

const storages = args.storage === 'both' || !args.storage ? (profileName === 'ci' ? ['file', 'extend'] : ['file', 'extend']) : [args.storage];
const report = { generatedAt: new Date().toISOString(), profile: profileName, seed, node: process.version, profileSizes: P, runs: [] };
for (const storage of storages) report.runs.push(await runStorage(storage));
report.capacity = capacityReport();
console.log('\n== capacity (in process)');
for (const row of report.capacity.rows) console.log('  ' + JSON.stringify(row));
const failures = report.runs.reduce((n, r) => n + r.failed.length, 0) + report.capacity.failed.length;
if (args.json) await writeFile(args.json, JSON.stringify(report, null, 2));
console.log(failures ? `\nFAILED: ${failures} invariant failure(s)` : `\nPASS: ${report.runs.reduce((n, r) => n + r.checks, 0)} checks across ${storages.join(' + ')} storage`);
process.exitCode = failures ? 1 : 0;
