// What a visitor sees, and where. The guided story and open drives show four places and a short More list; the
// bigger sample and private drives keep every screen, with Tonight and Passbook added.
export const simpleDrive = (workspace) => ['story', 'own'].includes(workspace?.variant);
export const storyDrive = (workspace) => workspace?.variant === 'story';
export const MAIN = ['tonight', 'runs', 'passbook', 'shelf'];

// Pages reachable in this drive for this member, in navigation order.
export function placesFor(workspace) {
  const role = workspace?.member?.role;
  if (simpleDrive(workspace)) return { main: MAIN, more: ['incidents', 'activity', 'posters'] };
  const more = ['overview', 'stock', 'requests', 'pickups', 'incidents', 'analytics', 'dispatch', 'activity', 'people', 'notifications']
    .filter((id) => (id !== 'notifications' || (workspace && role !== 'demo')) && (id !== 'people' || role === 'coordinator')
      && (id !== 'analytics' || ['coordinator', 'demo'].includes(role)));
  return { main: ['tonight', 'passbook'], more };
}
