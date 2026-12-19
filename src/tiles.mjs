// One drawn tile per unit. Keeps each tile where it is unless its holder changed, so the fewest possible move.
export function reassignTiles(previous, lanes) {
  const need = new Map(lanes);
  const kept = previous.map((lane) => {
    const left = need.get(lane) ?? 0;
    if (!left) return null;
    need.set(lane, left - 1);
    return lane;
  });
  const open = lanes.flatMap(([lane]) => Array(need.get(lane)).fill(lane));
  let i = 0;
  const next = kept.map((lane) => lane ?? open[i++]).filter((lane) => lane !== undefined);
  while (i < open.length) next.push(open[i++]);
  return next;
}
