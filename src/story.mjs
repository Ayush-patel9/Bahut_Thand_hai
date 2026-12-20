// Where the guided story stands, worked out from the drive itself, so a reload carries on where it was.
export const STORY_LOT = 'lot-blankets';
export const STORY_JACKETS = 'lot-jackets';
export const FIRST = 'need-seva';
export const SECOND = 'need-asha';
export const SECOND_JACKETS = 'need-asha-jackets';
export const NAMES = ['Priya', 'Ravi'];

export function storyRuns(workspace) {
  return workspace.pickups.filter((p) => p.stockId === STORY_LOT && p.status !== 'released');
}

export function storyStep(workspace) {
  const runs = storyRuns(workspace);
  if (!runs.length) return 1;
  const legs = runs.filter((p) => p.revision);
  if (!legs.length) {
    const [run] = runs;
    if (run.status === 'claimed') return 2;
    if (run.status === 'in_transit') return run.proposal ? 4 : 3;
  }
  if (runs.some((p) => p.status === 'in_transit')) return 5;
  const open = (workspace.incidents ?? []).some((i) => i.stockId === STORY_LOT && i.status !== 'resolved');
  // Only a leg a shelter counted can be short. A leg on its way back to the shelf is not lost, so it does not hold
  // the story at step 6 and is never written off by it.
  if (runs.some((p) => p.status === 'delivered' && p.unaccounted > 0) || open) return 6;
  return 7;
}

// The volunteer who won the blankets, and the one who did not.
export function storyPeople(workspace) {
  const runs = storyRuns(workspace);
  const winner = runs[0]?.volunteer ?? null;
  const other = winner ? NAMES.find((name) => name !== winner) ?? NAMES[1] : null;
  return { winner, other };
}
