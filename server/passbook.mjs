import { tally } from './ledger.mjs';

// The passbook as one member may see it. Coordinators and demo visitors get every line and the whole tally. A
// volunteer gets the lines that touch their own runs, a shelter the lines that touch its own request, and both get
// only whether the books add up, never the totals.
export async function readPassbook(store, id, state, member) {
  // The drive is read first (strongly consistent) and the lines up to its version second, so they always match.
  const lines = typeof store.ledger === 'function' ? await store.ledger(id, state.version) : [];
  const result = tally(state, lines);
  if (['coordinator', 'demo'].includes(member.role)) return { through: state.version, lines, tally: result };
  const mine = new Set();
  for (const p of state.pickups) {
    if ((member.role === 'volunteer' && p.owner === member.actor) || (member.role === 'shelter' && p.requestId === member.scope)) {
      for (const lane of ['held', 'road', 'back', 'missing']) mine.add(`${lane}:${p.id}`);
    }
  }
  if (member.role === 'shelter') mine.add(`shelter:${member.scope}`);
  const touches = (move) => mine.has(move.from) || mine.has(move.to);
  const visible = lines.map((line) => {
    const moves = (line.moves ?? []).filter(touches);
    if (!moves.length) return null;
    const accounts = new Set(moves.flatMap((move) => [move.from, move.to, `stock:${move.stockId}`]));
    const labels = Object.fromEntries(Object.entries(line.labels ?? {}).filter(([key]) => accounts.has(key)));
    return { version: line.version, from: line.from, at: line.at, kind: line.kind, moves, labels };
  }).filter(Boolean);
  return { through: state.version, lines: visible, tally: { ok: result.ok, through: result.through } };
}
