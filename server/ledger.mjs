// The passbook: who holds every unit of every lot, and the line each saved change adds. Pure functions, no I/O,
// so the server, the tests and the browser all use the same rules.
//
// Holders: shelf, held:<pickup> (promised, not collected), road:<pickup> (collected), back:<pickup> (coming back
// to the collection point), shelter:<request> (confirmed on arrival), missing:<pickup> (not accounted for),
// lost (written off with a reason). `outside` is where logged stock comes from and corrected stock goes to.
// For every lot the holders always add up to what was logged, and no holder ever goes below zero.
export const OUTSIDE = 'outside';
export const STATUSES = ['claimed', 'open', 'in_transit', 'delivered', 'released', 'return_due', 'returned_to_source'];

export function accounts(workspace) {
  const book = new Map();
  const post = (stockId, account, units) => {
    if (!units) return;
    if (!book.has(stockId)) book.set(stockId, new Map());
    const lot = book.get(stockId);
    const next = (lot.get(account) ?? 0) + units;
    if (next === 0) lot.delete(account); else lot.set(account, next);
  };
  for (const lot of workspace.stock) {
    if (!book.has(lot.id)) book.set(lot.id, new Map());
    post(lot.id, 'shelf', lot.quantity - (lot.notFound ?? 0));
    post(lot.id, 'notfound', lot.notFound ?? 0);
  }
  for (const p of workspace.pickups) {
    const returned = p.returned ?? 0;
    const lost = p.writtenOff ?? 0;
    switch (p.status) {
      case 'released': continue;
      case 'claimed':
      case 'open': post(p.stockId, `held:${p.id}`, p.quantity); break;
      case 'in_transit': post(p.stockId, `road:${p.id}`, p.quantity); break;
      case 'return_due': post(p.stockId, `back:${p.id}`, p.quantity - returned - lost); break;
      case 'returned_to_source': break;
      case 'delivered': {
        const received = p.received ?? p.quantity; // rows from before receipts were counted carry no count
        post(p.stockId, `shelter:${p.requestId}`, received);
        post(p.stockId, `missing:${p.id}`, p.quantity - received - returned - lost);
        break;
      }
      default: throw new Error(`ledger: unknown pickup status "${p.status}"`);
    }
    post(p.stockId, 'lost', lost);
    post(p.stockId, 'shelf', returned - p.quantity);
  }
  return book;
}

// Holders of one lot as a plain object, for the workspace view.
export function holdersOf(workspace) {
  return new Map([...accounts(workspace)].map(([stockId, lot]) => [stockId, Object.fromEntries(lot)]));
}

// The transfers that turn `before` into `after`. Every transfer has a giver and a taker.
export function movements(before, after) {
  const a = before ? accounts(before) : new Map();
  const b = after ? accounts(after) : new Map();
  const moves = [];
  for (const stockId of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const was = a.get(stockId) ?? new Map();
    const now = b.get(stockId) ?? new Map();
    const givers = [], takers = [];
    let net = 0;
    for (const account of [...new Set([...was.keys(), ...now.keys()])].sort()) {
      const d = (now.get(account) ?? 0) - (was.get(account) ?? 0);
      net += d;
      if (d < 0) givers.push([account, -d]);
      if (d > 0) takers.push([account, d]);
    }
    if (net > 0) givers.push([OUTSIDE, net]);
    if (net < 0) takers.push([OUTSIDE, -net]);
    for (let g = 0, t = 0; g < givers.length && t < takers.length;) {
      const units = Math.min(givers[g][1], takers[t][1]);
      moves.push({ stockId, from: givers[g][0], to: takers[t][0], units });
      if (!(givers[g][1] -= units)) g++;
      if (!(takers[t][1] -= units)) t++;
    }
  }
  return moves;
}

// Names as they were when the line was written, because old pickup rows can later be pruned.
function labelsFor(moves, snapshots) {
  const labels = {};
  const find = (list, id) => {
    for (const state of snapshots) {
      const row = state?.[list]?.find((entry) => entry.id === id);
      if (row) return row;
    }
    return null;
  };
  for (const move of moves) {
    const lot = find('stock', move.stockId);
    if (lot) labels[`stock:${move.stockId}`] = { name: lot.name, item: lot.item };
    for (const account of [move.from, move.to]) {
      const [lane, id] = account.split(':');
      if (!id || labels[account]) continue;
      if (lane === 'shelter') {
        const request = find('requests', id);
        if (request) labels[account] = { shelter: request.name };
        continue;
      }
      const pickup = find('pickups', id);
      if (!pickup) continue;
      labels[account] = { volunteer: pickup.status === 'open' ? null : pickup.volunteer ?? null,
        shelter: find('requests', pickup.requestId)?.name ?? null,
        ...(pickup.revision && { leg: pickup.revision.leg }) };
    }
  }
  return labels;
}

// One passbook line per saved change. `before` is null only when a drive is created. A line may cover more than
// one version when expiries are applied together, so it records the version it starts from as well.
export function entryFor({ drive, before, after, action = {}, actor = {}, at }) {
  const opening = before && before.ledgerFrom == null ? movements(null, before) : null;
  const moves = movements(before ?? null, after);
  return {
    drive, version: after.version, from: before ? before.version : 0, at,
    actionId: action.id ?? null, kind: action.type ?? 'create',
    actor: actor.actor ?? null, role: actor.role ?? null,
    ...(opening && { opening }),
    moves,
    labels: labelsFor([...(opening ?? []), ...moves], [after, before]),
  };
}

// Adds the passbook up from its first line.
export function replay(entries) {
  const book = new Map(), problems = [];
  let previous = null;
  const apply = (version, m) => {
    if (!Number.isInteger(m.units) || m.units <= 0) problems.push({ version, reason: 'bad amount' });
    if (!book.has(m.stockId)) book.set(m.stockId, new Map());
    const lot = book.get(m.stockId);
    for (const [account, d] of [[m.from, -m.units], [m.to, m.units]]) {
      if (account === OUTSIDE) continue;
      const next = (lot.get(account) ?? 0) + d;
      if (next < 0) problems.push({ version, stockId: m.stockId, reason: `${account} went below zero` });
      if (next === 0) lot.delete(account); else lot.set(account, next);
    }
  };
  for (const e of entries) {
    const from = e.from ?? e.version - 1;
    if (previous !== null && from !== previous) problems.push({ version: e.version, reason: `line ${previous + 1} is missing` });
    if (e.problem) problems.push({ version: e.version, reason: `line could not be built: ${e.problem}` });
    previous = e.version;
    for (const m of e.opening ?? []) apply(e.version, m);
    for (const m of e.moves ?? []) apply(e.version, m);
  }
  return { book, problems, through: previous ?? 0 };
}

// Compares the passbook with the live document. `ok` is null when the first lines are no longer stored.
export function tally(workspace, entries) {
  if (workspace.ledgerFrom == null) {
    return { ok: null, reason: 'This drive has no passbook yet. The next change starts one.', through: 0, lines: 0, lots: [], problems: [] };
  }
  const first = entries[0];
  if (!first || first.version > workspace.ledgerFrom) {
    return { ok: null, reason: 'The first passbook lines have expired, so it cannot be added up from the start.', through: entries.at(-1)?.version ?? 0, lines: entries.length, lots: [], problems: [] };
  }
  const live = accounts(workspace);
  const { book, problems, through } = replay(entries);
  for (const stockId of book.keys()) {
    if (!live.has(stockId)) problems.push({ version: through, stockId, reason: 'unknown lot' });
  }
  if (through !== workspace.version) problems.push({ version: through, reason: `passbook stops at ${through}, drive is at ${workspace.version}` });
  const lots = workspace.stock.map((lot) => {
    const want = live.get(lot.id) ?? new Map(), got = book.get(lot.id) ?? new Map();
    for (const account of new Set([...want.keys(), ...got.keys()])) {
      const a = want.get(account) ?? 0, b = got.get(account) ?? 0;
      if (a !== b) problems.push({ version: through, stockId: lot.id, reason: `${account}: live ${a}, passbook ${b}` });
      if (a < 0) problems.push({ version: through, stockId: lot.id, reason: `${account} is below zero` });
    }
    const counted = [...got.values()].reduce((s, n) => s + n, 0);
    if (counted !== lot.quantity) problems.push({ version: through, stockId: lot.id, reason: `counted ${counted} of ${lot.quantity}` });
    return { stockId: lot.id, logged: lot.quantity, counted, holders: Object.fromEntries(got) };
  });
  return { ok: problems.length === 0, through, lines: entries.length, lots, problems };
}
