import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyCommand, initialWorkspace, workspaceView, unaccountedOf } from './domain.mjs';
import { expired } from './sweep.mjs';
import { accounts, entryFor, movements, replay, tally, OUTSIDE } from './ledger.mjs';
import { storyWorkspace } from './story.mjs';

// A seeded random source, so a failing run can be repeated exactly.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Drives a workspace through commands and keeps its passbook the way the server does: one line per saved version.
function book(start, at) {
  const state = structuredClone(start);
  state.ledgerFrom = state.version;
  const lines = [entryFor({ drive: 'd', before: null, after: state, at })];
  return {
    state, lines,
    apply(command, now) {
      const next = applyCommand(this.state, command, now, [randomUUID(), randomUUID()]);
      return this.save(next, command, now);
    },
    save(next, command, now) {
      if (next === this.state) return false;
      next.ledgerFrom ??= this.state.ledgerFrom;
      this.lines.push(entryFor({ drive: 'd', before: this.state, after: next, action: command, actor: { role: 'demo' }, at: now }));
      this.state = next;
      return true;
    },
  };
}

const holders = (state, stockId) => Object.fromEntries(accounts(state).get(stockId) ?? []);

test('the 20-blanket story writes exactly the passbook in the plan and tallies 20 of 20', () => {
  const now = '2026-12-20T15:00:00.000Z';
  const drive = book(storyWorkspace(now), now);
  const { state } = drive;
  const blankets = state.stock.find((lot) => lot.item === 'Blankets');
  const jackets = state.stock.find((lot) => lot.item === 'Jackets');
  const seva = state.requests.find((r) => r.name === 'Seva Community Home');
  const ashaBlankets = state.requests.find((r) => r.name === 'Asha Night Shelter' && r.item === 'Blankets');
  const ashaJackets = state.requests.find((r) => r.name === 'Asha Night Shelter' && r.item === 'Jackets');
  assert.deepEqual(drive.lines[0].moves, [
    { stockId: blankets.id, from: OUTSIDE, to: 'shelf', units: 20 },
    { stockId: jackets.id, from: OUTSIDE, to: 'shelf', units: 6 },
  ].sort((a, b) => (a.stockId < b.stockId ? -1 : 1)));

  const pickupBy = '2026-12-20T15:30:00.000Z';
  const claim = { id: randomUUID(), type: 'claim', stockId: blankets.id, requestId: seva.id, quantity: 20, volunteer: 'Priya', pickupBy };
  drive.apply(claim, now);
  assert.deepEqual(drive.lines.at(-1).moves, [{ stockId: blankets.id, from: 'shelf', to: `held:${claim.id}`, units: 20 }]);
  drive.apply({ id: randomUUID(), type: 'claim', stockId: jackets.id, requestId: ashaJackets.id, quantity: 6, volunteer: 'Ravi', pickupBy }, now);
  drive.apply({ id: randomUUID(), type: 'collect', targetId: claim.id }, now);
  assert.deepEqual(drive.lines.at(-1).moves, [{ stockId: blankets.id, from: `held:${claim.id}`, to: `road:${claim.id}`, units: 20 }]);

  // Seva needs 12 now. In the story the change waits on the driver's phone: proposing it and changing the request
  // move nothing; only the driver's yes splits the bag into two legs.
  drive.apply({ id: randomUUID(), type: 'edit-request', targetId: seva.id, quantity: 12, priority: seva.priority, planVersion: drive.state.version }, now);
  assert.deepEqual(drive.lines.at(-1).moves, [], 'changing what a shelter needs moves nothing');
  const change = { id: randomUUID(), type: 'revise-run', targetId: claim.id, sourceTotal: 12, toRequestId: ashaBlankets.id, confirmed: true, planVersion: drive.state.version };
  drive.apply(change, now);
  assert.deepEqual(drive.lines.at(-1).moves, [], 'a proposal moves nothing until the driver answers');
  const proposal = drive.state.pickups.find((p) => p.id === claim.id).proposal;
  assert.ok(proposal, 'the change waits for the driver');
  assert.deepEqual(holders(drive.state, blankets.id), { [`road:${claim.id}`]: 20 });
  drive.apply({ id: randomUUID(), type: 'accept-plan', targetId: claim.id, proposalId: proposal.id }, now);
  const legs = drive.state.pickups.filter((p) => p.revision && p.id !== claim.id && p.revision.rootId === claim.id);
  const keep = legs.find((p) => p.revision.leg === 'keep');
  const send = legs.find((p) => p.revision.leg === 'send');
  assert.equal(keep.quantity, 12);
  assert.equal(send.quantity, 8);
  assert.deepEqual(drive.lines.at(-1).moves.map(({ from, to, units }) => [from, to.split(':')[0], units]).sort(),
    [[`road:${claim.id}`, 'road', 12], [`road:${claim.id}`, 'road', 8]].sort());

  drive.apply({ id: randomUUID(), type: 'deliver', targetId: keep.id, received: 12 }, now);
  assert.deepEqual(drive.lines.at(-1).moves, [{ stockId: blankets.id, from: `road:${keep.id}`, to: `shelter:${seva.id}`, units: 12 }]);
  drive.apply({ id: randomUUID(), type: 'deliver', targetId: send.id, received: 7, condition: 'Damaged' }, now);
  assert.deepEqual(drive.lines.at(-1).moves.map(({ to, units }) => [to, units]).sort(),
    [[`missing:${send.id}`, 1], [`shelter:${ashaBlankets.id}`, 7]].sort());

  const report = { id: randomUUID(), type: 'report-incident', targetId: send.id, kind: 'damaged', quantity: 1, note: 'One blanket is torn.' };
  drive.apply(report, now);
  assert.deepEqual(drive.lines.at(-1).moves, [], 'reporting moves nothing');
  drive.apply({ id: randomUUID(), type: 'resolve-incident', targetId: report.id, expectedStatus: 'reported', writtenOff: 1, note: 'Torn, written off.' }, now);
  assert.deepEqual(drive.lines.at(-1).moves, [{ stockId: blankets.id, from: `missing:${send.id}`, to: 'lost', units: 1 }]);

  assert.deepEqual(holders(drive.state, blankets.id), { [`shelter:${seva.id}`]: 12, [`shelter:${ashaBlankets.id}`]: 7, lost: 1 });
  const result = tally(drive.state, drive.lines);
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  assert.equal(result.through, drive.state.version);
  assert.equal(result.lots.find((lot) => lot.stockId === blankets.id).counted, 20);
  // Labels keep the names as they were, so a line still reads correctly after old pickups are pruned.
  assert.equal(drive.lines.at(-1).labels[`missing:${send.id}`].volunteer, 'Priya');
  assert.equal(drive.lines.at(-1).labels[`stock:${blankets.id}`].name, 'Hostel Gate');
});

// Random actions against the real reducer. Every accepted change is booked; after each one every lot adds up, no
// holder is below zero, and the running passbook equals what the document says. The run is split into short drives
// so none fills up its caps (180 pickups, 20 reports) and every lifecycle path keeps being exercised.
function fuzz(seed, target, { privateDrive, lateStart }) {
  const roll = random(seed);
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const int = (lo, hi) => lo + Math.floor(roll() * (hi - lo + 1));
  let clock = Date.parse('2026-12-20T10:00:00.000Z');
  const now = () => new Date(clock).toISOString();
  const actors = Array.from({ length: 40 }, (_, i) => `volunteer-${i}`);
  const items = ['Blankets', 'Blankets', 'Sweaters', 'Jackets'];
  const areas = ['North', 'East'];
  let accepted = 0, refused = 0, drives = 0;
  const kinds = {};
  const started = performance.now();
  const committed = (s, request) => s.pickups.filter((p) => p.requestId === request.id && !['released', 'return_due', 'returned_to_source'].includes(p.status))
    .reduce((sum, p) => sum + (p.status === 'delivered' ? p.received ?? p.quantity : p.quantity), 0);

  const generators = {
    'add-stock': (s) => s.stock.length < 12 && { type: 'add-stock', name: `Lot ${s.stock.length}`, area: pick(areas), item: pick(items), size: 'Adult M', quantity: int(1, 60), inspected: true },
    'edit-stock': (s) => s.stock.length && { type: 'edit-stock', targetId: pick(s.stock).id, quantity: int(0, 80), planVersion: s.version },
    'add-request': (s) => s.requests.length < 12 && { type: 'add-request', name: `Shelter ${s.requests.length}`, area: pick(areas), item: pick(items), size: 'Adult M', quantity: int(1, 60), priority: pick(['Urgent', 'High', 'Normal']) },
    'edit-request': (s) => s.requests.length && { type: 'edit-request', targetId: pick(s.requests).id, quantity: int(0, 80), priority: 'High', planVersion: s.version },
    claim: (s) => {
      const matches = workspaceView(s, 'test', now()).matches;
      if (!matches.length) return null;
      const match = pick(matches);
      const quantity = int(1, match.quantity);
      return { type: 'claim', stockId: match.stockId, requestId: match.requestId, quantity, volunteer: `V${int(1, 99)}`, actor: pick(actors),
        capacity: quantity, ...(roll() < 0.7 && { pickupBy: new Date(clock + int(5, 90) * 60000).toISOString() }) };
    },
    'claim-reopened': (s) => {
      const open = s.pickups.filter((p) => p.status === 'open');
      return open.length && { type: 'claim-reopened', targetId: pick(open).id, volunteer: 'Backup', actor: pick(actors), pickupBy: new Date(clock + 30 * 60000).toISOString() };
    },
    collect: (s) => {
      const rows = s.pickups.filter((p) => p.status === 'claimed');
      if (!rows.length) return false;
      const p = pick(rows);
      return { type: 'collect', targetId: p.id, ...(roll() < 0.25 && { counted: int(0, p.quantity) }) };
    },
    release: (s) => { const rows = s.pickups.filter((p) => p.status === 'claimed'); return rows.length && { type: 'release', targetId: pick(rows).id }; },
    reopen: (s) => { const rows = s.pickups.filter((p) => p.status === 'claimed' && p.pickupBy && p.pickupBy <= now()); return rows.length && { type: 'reopen', targetId: pick(rows).id }; },
    'free-items': (s) => { const rows = s.pickups.filter((p) => p.status === 'open'); return rows.length && { type: 'free-items', targetId: pick(rows).id }; },
    deliver: (s) => {
      const rows = s.pickups.filter((p) => p.status === 'in_transit' && !p.proposal);
      if (!rows.length) return null;
      const p = pick(rows);
      return { type: 'deliver', targetId: p.id, received: roll() < 0.6 ? p.quantity : int(0, p.quantity), condition: pick(['Usable', 'Damaged']) };
    },
    'return-items': (s) => {
      const rows = s.pickups.filter((p) => (p.status === 'delivered' && unaccountedOf(p) > 0) || p.status === 'return_due');
      if (!rows.length) return null;
      const p = pick(rows);
      return { type: 'return-items', targetId: p.id, totalReturned: int((p.returned ?? 0) + 1, Math.max((p.returned ?? 0) + 1, p.quantity)) };
    },
    'revise-run': (s) => {
      const rows = s.pickups.filter((p) => p.status === 'in_transit' && !p.proposal);
      if (!rows.length) return null;
      const p = pick(rows);
      const source = s.requests.find((r) => r.id === p.requestId);
      // A private drive changes the shelter's total first and then proposes the split, as the coordinator does.
      if (privateDrive && source.quantity >= committed(s, source)) {
        return { type: 'edit-request', targetId: source.id, quantity: int(0, Math.max(0, source.quantity - 1)), priority: source.priority, planVersion: s.version };
      }
      const others = s.requests.filter((r) => r.id !== source.id && r.item === source.item);
      return { type: 'revise-run', targetId: p.id, sourceTotal: privateDrive ? source.quantity : int(0, source.quantity),
        toRequestId: others.length && roll() < 0.7 ? pick(others).id : null, confirmed: true, planVersion: s.version };
    },
    'accept-plan': (s) => { const rows = s.pickups.filter((p) => p.proposal); if (!rows.length) return null; const p = pick(rows); return { type: roll() < 0.8 ? 'accept-plan' : 'decline-plan', targetId: p.id, proposalId: p.proposal.id }; },
    'report-incident': (s) => {
      const rows = s.pickups.filter((p) => ['delivered', 'return_due'].includes(p.status) && unaccountedOf(p) > 0);
      if (!rows.length) return null;
      const p = pick(rows);
      return { type: 'report-incident', targetId: p.id, kind: pick(['lost', 'damaged', 'missing']), quantity: int(1, unaccountedOf(p)), note: 'Fuzz report' };
    },
    'resolve-incident': (s) => {
      const open = (s.incidents ?? []).filter((i) => i.status !== 'resolved');
      if (!open.length) return null;
      const incident = pick(open);
      let left = incident.quantity;
      const outcome = {};
      for (const key of ['returned', 'received', 'writtenOff']) { const n = int(0, left); outcome[key] = n; left -= n; }
      outcome.stillMissing = left;
      return { type: 'resolve-incident', targetId: incident.id, expectedStatus: incident.status, ...outcome, physicallyReturned: true, shelterConfirmed: true, note: 'Fuzz resolution' };
    },
    'correct-receipt': (s) => {
      const rows = s.pickups.filter((p) => p.status === 'delivered');
      if (!rows.length) return null;
      const p = pick(rows);
      return { type: 'correct-receipt', targetId: p.id, received: int(0, p.quantity), expectedRevision: p.receiptHistory?.length ?? 0, reason: 'Recount at the door' };
    },
    pledge: (s) => s.stock.length && { type: 'pledge', stockId: pick(s.stock).id, quantity: int(1, 20) },
    'receive-pledge': (s) => { const rows = (s.pledges ?? []).filter((p) => p.status === 'pending'); if (!rows.length) return null; const p = pick(rows); return { type: 'receive-pledge', targetId: p.id, inspected: true, quantity: int(1, p.quantity) }; },
  };
  const weights = Object.entries({ 'add-stock': 4, 'edit-stock': 1, 'add-request': 4, 'edit-request': 1, claim: 16, 'claim-reopened': 2, collect: 10, release: 2, reopen: 2,
    'free-items': 1, deliver: 9, 'return-items': 3, 'revise-run': 6, 'accept-plan': privateDrive ? 5 : 0, 'report-incident': 3, 'resolve-incident': 3,
    'correct-receipt': 2, pledge: 1, 'receive-pledge': 1, expire: privateDrive ? 2 : 0 });
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  const choose = () => { let r = roll() * total; for (const [kind, w] of weights) { if ((r -= w) < 0) return kind; } return 'claim'; };

  const finished = [];
  while (accepted < target) {
    drives++;
    let start = initialWorkspace('empty', now());
    if (privateDrive) start.access = [{ role: 'coordinator', actor: 'coordinator', hash: 'x' }];
    const drive = book(start, now());
    if (lateStart) {
      // A drive that ran before the passbook existed: its first line brings the balance forward.
      let early = start;
      for (const [name, quantity] of [['Old depot', 30], ['Old store', 12]]) {
        early = applyCommand(early, { id: randomUUID(), type: 'add-stock', name, area: 'North', item: 'Blankets', quantity, inspected: true }, now());
      }
      early = applyCommand(early, { id: randomUUID(), type: 'add-request', name: 'Old shelter', area: 'North', item: 'Blankets', quantity: 20, priority: 'High' }, now());
      const match = workspaceView(early, 'test', now()).matches[0];
      early = applyCommand(early, { id: randomUUID(), type: 'claim', ...match, volunteer: 'Early', actor: 'early' }, now());
      const next = applyCommand(early, { id: randomUUID(), type: 'add-stock', name: 'Late lot', area: 'East', item: 'Sweaters', quantity: 9, inspected: true }, now());
      next.ledgerFrom = next.version;
      drive.lines.length = 0;
      drive.lines.push(entryFor({ drive: 'd', before: early, after: next, action: { type: 'add-stock' }, at: now() }));
      drive.state = next;
    }
    const running = replay(drive.lines).book;
    let session = 0;
    for (let tries = 0; session < 300 && accepted < target && tries < 3000; tries++) {
      clock += int(0, 90) * 1000 + (roll() < 0.02 ? 61 * 60000 : 0);
      const kind = choose();
      const before = drive.state;
      let saved = false;
      let booked = kind;
      if (kind === 'expire') {
        saved = drive.save(expired(before, now()), { type: 'expire' }, now());
      } else {
        const fields = generators[kind](before);
        if (!fields) continue;
        booked = fields.type;
        const command = { id: randomUUID(), role: 'coordinator', ...fields };
        if (!privateDrive) { delete command.actor; delete command.role; }
        try { saved = drive.apply(command, now()); } catch (error) { if (!('status' in error)) throw error; refused++; continue; }
      }
      if (!saved) continue;
      accepted++;
      session++;
      kinds[booked] = (kinds[booked] ?? 0) + 1;
      const line = drive.lines.at(-1);
      for (const move of line.moves) {
        const lot = running.get(move.stockId) ?? new Map();
        running.set(move.stockId, lot);
        for (const [account, d] of [[move.from, -move.units], [move.to, move.units]]) {
          if (account === OUTSIDE) continue;
          const value = (lot.get(account) ?? 0) + d;
          assert.ok(value >= 0, `seed ${seed}: ${account} below zero after ${booked}`);
          if (value) lot.set(account, value); else lot.delete(account);
        }
      }
      const live = accounts(drive.state);
      for (const lot of drive.state.stock) {
        const holdersNow = live.get(lot.id) ?? new Map();
        const sum = [...holdersNow.values()].reduce((a, b) => a + b, 0);
        assert.equal(sum, lot.quantity, `seed ${seed}: lot ${lot.name} adds up to ${sum}, logged ${lot.quantity} after ${booked}`);
        for (const [account, units] of holdersNow) assert.ok(units > 0, `seed ${seed}: ${account} is ${units}`);
        assert.deepEqual(Object.fromEntries(running.get(lot.id) ?? []), Object.fromEntries(holdersNow), `seed ${seed}: passbook differs after ${booked}`);
      }
    }
    finished.push(drive);
  }
  if (process.env.FUZZ_REPORT) console.log(seed, { accepted, refused, drives, ms: Math.round(performance.now() - started), kinds });
  return { drives: finished, accepted, refused, kinds };
}

test("the driver's yes stands after an unrelated change, and is refused after a change to the same need", () => {
  const now = '2026-12-20T15:00:00.000Z';
  const proposed = () => {
    const drive = book(storyWorkspace(now), now);
    const s = drive.state;
    const blankets = s.stock.find((lot) => lot.item === 'Blankets');
    const jackets = s.stock.find((lot) => lot.item === 'Jackets');
    const seva = s.requests.find((r) => r.name === 'Seva Community Home');
    const asha = s.requests.find((r) => r.name === 'Asha Night Shelter' && r.item === 'Blankets');
    const ashaJackets = s.requests.find((r) => r.name === 'Asha Night Shelter' && r.item === 'Jackets');
    const pickupBy = '2026-12-20T15:30:00.000Z';
    const claim = { id: randomUUID(), type: 'claim', stockId: blankets.id, requestId: seva.id, quantity: 20, volunteer: 'Priya', pickupBy };
    drive.apply(claim, now);
    drive.apply({ id: randomUUID(), type: 'collect', targetId: claim.id }, now);
    drive.apply({ id: randomUUID(), type: 'edit-request', targetId: seva.id, quantity: 12, priority: seva.priority, planVersion: drive.state.version }, now);
    drive.apply({ id: randomUUID(), type: 'revise-run', targetId: claim.id, sourceTotal: 12, toRequestId: asha.id, confirmed: true, planVersion: drive.state.version }, now);
    const proposal = drive.state.pickups.find((p) => p.id === claim.id).proposal;
    assert.ok(proposal);
    return { drive, claim, proposal, blankets, jackets, asha, ashaJackets, pickupBy };
  };
  const yes = (drive, claim, proposal) => drive.apply({ id: randomUUID(), type: 'accept-plan', targetId: claim.id, proposalId: proposal.id }, now);

  // Ravi claims the jackets between the proposal and Priya's answer: her yes still splits the bag 12 + 8.
  {
    const { drive, claim, proposal, blankets, jackets, ashaJackets, pickupBy } = proposed();
    drive.apply({ id: randomUUID(), type: 'claim', stockId: jackets.id, requestId: ashaJackets.id, quantity: 6, volunteer: 'Ravi', pickupBy }, now);
    // A DynamoDB round trip may return every field in a different order.
    drive.state = JSON.parse(JSON.stringify(drive.state), (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse()) : value);
    yes(drive, claim, proposal);
    const legs = drive.state.pickups.filter((p) => p.revision?.rootId === claim.id && p.id !== claim.id);
    assert.deepEqual(legs.map((p) => `${p.revision.leg} ${p.quantity}`).sort(), ['keep 12', 'send 8']);
    assert.ok(!drive.state.pickups.some((p) => p.proposal), 'no change is left waiting');
    assert.deepEqual(Object.values(holders(drive.state, blankets.id)).sort((a, b) => a - b), [8, 12]);
    const sum = tally(drive.state, drive.lines);
    assert.equal(sum.ok, true, JSON.stringify(sum.problems));
  }
  // Asha's need for blankets changes before the answer: the yes is refused and nothing moves.
  {
    const { drive, claim, proposal, blankets, asha } = proposed();
    drive.apply({ id: randomUUID(), type: 'edit-request', targetId: asha.id, quantity: asha.quantity - 3, priority: asha.priority, planVersion: drive.state.version }, now);
    const before = structuredClone(drive.state.pickups);
    assert.throws(() => yes(drive, claim, proposal), /Plan changed/);
    assert.deepEqual(drive.state.pickups, before);
    assert.deepEqual(holders(drive.state, blankets.id), { [`road:${claim.id}`]: 20 });
  }
});

test('the real reducer keeps the books for 21,000 random accepted changes over three seeds', () => {
  const runs = [
    fuzz(11, 7000, { privateDrive: false, lateStart: false }),
    fuzz(29, 7000, { privateDrive: true, lateStart: false }),
    fuzz(47, 7000, { privateDrive: true, lateStart: true }),
  ];
  for (const { drives, accepted, kinds } of runs) {
    assert.equal(accepted, 7000);
    for (const kind of ['claim', 'collect', 'deliver', 'revise-run', 'return-items', 'resolve-incident', 'correct-receipt', 'edit-stock', 'claim-reopened', 'pledge']) {
      assert.ok(kinds[kind] >= 10, `the fuzz exercised ${kind} only ${kinds[kind] ?? 0} times`);
    }
    for (const drive of drives) {
      const result = tally(drive.state, drive.lines);
      assert.equal(result.ok, true, JSON.stringify(result.problems.slice(0, 3)));
    }
  }
  for (const run of runs.slice(1)) {
    assert.ok(run.kinds.expire >= 10 && run.kinds['accept-plan'] >= 10, `private drives exercise expiry and driver approval: ${JSON.stringify(run.kinds)}`);
  }
  assert.ok(runs[2].drives.every((drive) => drive.lines[0].opening.length > 0), 'a late start brings the balance forward');
});

test('one changed count or one missing line is caught, and a drive without a passbook says so', () => {
  const now = '2026-12-20T15:00:00.000Z';
  const drive = book(storyWorkspace(now), now);
  const lot = drive.state.stock[0];
  const seva = drive.state.requests[0];
  const claim = { id: randomUUID(), type: 'claim', stockId: lot.id, requestId: seva.id, quantity: 5, volunteer: 'Priya', pickupBy: '2026-12-20T15:30:00.000Z' };
  drive.apply(claim, now);
  drive.apply({ id: randomUUID(), type: 'collect', targetId: claim.id }, now);
  drive.apply({ id: randomUUID(), type: 'deliver', targetId: claim.id, received: 5 }, now);
  assert.equal(tally(drive.state, drive.lines).ok, true);

  const altered = structuredClone(drive.state);
  altered.pickups[0].received = 4;
  const changed = tally(altered, drive.lines);
  assert.equal(changed.ok, false);
  assert.ok(changed.problems.some((p) => /missing:|shelter:/.test(p.reason)), JSON.stringify(changed.problems));

  const gap = tally(drive.state, drive.lines.filter((line, index) => index !== 2));
  assert.equal(gap.ok, false);
  assert.ok(gap.problems.some((p) => /line 3 is missing/.test(p.reason)), JSON.stringify(gap.problems));

  const shortened = tally(drive.state, drive.lines.slice(0, -1));
  assert.equal(shortened.ok, false);
  assert.ok(shortened.problems.some((p) => /passbook stops at/.test(p.reason)));

  const negative = structuredClone(drive.lines);
  negative[2].moves[0].units = 50;
  assert.ok(replay(negative).problems.some((p) => /below zero/.test(p.reason)));

  const legacy = structuredClone(drive.state);
  delete legacy.ledgerFrom;
  assert.equal(tally(legacy, []).ok, null);
  assert.equal(tally(drive.state, drive.lines.slice(2)).ok, null, 'expired first lines give no verdict rather than a false one');
});

test('movements pair every giver with a taker', () => {
  const now = '2026-12-20T15:00:00.000Z';
  const before = storyWorkspace(now);
  const after = structuredClone(before);
  after.stock[0].quantity = 17;
  assert.deepEqual(movements(before, after), [{ stockId: before.stock[0].id, from: 'shelf', to: OUTSIDE, units: 3 }]);
  assert.deepEqual(movements(before, before), []);
});

test('a transfer for a lot missing from the drive invalidates the tally', () => {
  const now = new Date().toISOString();
  const drive = book(storyWorkspace(now), now);
  drive.lines[0].moves.push({ stockId: 'ghost', from: OUTSIDE, to: 'shelf', units: 1 });
  assert.equal(tally(drive.state, drive.lines).ok, false);
});

test('two due reservations are released in one saved version', () => {
  const now = new Date().toISOString();
  const drive = book(storyWorkspace(now), now);
  drive.state.pickups = ['one','two'].map(id => ({ id, stockId:'lot-blankets', requestId:'need-seva', status:'claimed', quantity:10, expiresAt:now }));
  const next = expired(drive.state, now);
  assert.equal(next.version, drive.state.version + 1);
  assert.equal(next.pickups.filter(p => p.status === 'released').length, 2);
});

test('after a need drops the two drivers can hand over their displayed shares in either order', () => {
  const now = new Date().toISOString();
  for (const order of [[0,1],[1,0]]) {
    const drive = book(storyWorkspace(now), now);
    for (const volunteer of ['Priya','Ravi']) {
      const id = randomUUID();
      drive.apply({ id, type:'claim', stockId:'lot-blankets', requestId:'need-seva', volunteer, quantity:10,
        pickupBy:new Date(Date.now()+1800000).toISOString() }, now);
      drive.apply({ id:randomUUID(), type:'collect', targetId:id }, now);
    }
    drive.apply({ id:randomUUID(), type:'edit-request', targetId:'need-seva', priority:'High', quantity:12, planVersion:drive.state.version }, now);
    const loads = workspaceView(drive.state, 'test', now).pickups;
    assert.deepEqual(loads.map(p => p.quantity - p.surplus), [2,10]);
    assert.throws(() => drive.apply({ id:randomUUID(), type:'deliver', targetId:loads[0].id, received:3 }, now), /Request reduced/);
    for (const i of order) drive.apply({ id:randomUUID(), type:'deliver', targetId:loads[i].id, received:loads[i].quantity - loads[i].surplus }, now);
    assert.equal(tally(drive.state, drive.lines).ok, true);
    assert.equal(holders(drive.state,'lot-blankets')['shelter:need-seva'],12);
  }
});

test('manual partial claims and unexpected shortages never trigger the scripted write-off', async () => {
  const { followsStory } = await import('../src/story.mjs');
  const drive = storyWorkspace(new Date().toISOString());
  const base = { stockId:'lot-blankets', requestId:'need-seva', volunteer:'Priya', quantity:1, status:'claimed' };
  drive.pickups = [base];
  assert.equal(followsStory(drive), false);
  const split = { ...base, status:'delivered', revision:{changeId:'split'} };
  drive.pickups = [{ ...split, received:12, quantity:12 }, { ...split, requestId:'need-asha', quantity:8, received:5 }];
  assert.equal(followsStory(drive), false);
  Object.assign(drive.pickups[1], { received:7, receiptCondition:'Damaged' });
  assert.equal(followsStory(drive), true);
  drive.incidents = [{ stockId:'lot-blankets', kind:'lost', status:'reported' }];
  assert.equal(followsStory(drive), false);
});
