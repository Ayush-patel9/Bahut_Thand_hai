// Voluntary live location for active trips.
// Positions are stored apart from the workspace document, one item per volunteer, holding only the latest fix.
// There is no history. An item is removed when sharing stops, when the trip ends and after a short expiry.
import { DomainError } from './domain.mjs';

export const STALE_SECONDS = 90;
const KEEP_SECONDS = 900;
const ACTIVE = ['claimed', 'in_transit', 'return_due'];
const STATES = ['sharing', 'paused', 'stopped'];
const keyFor = (id, actor) => `loc:${id}:${actor}`;

export const activeTrips = (workspace, actor) => workspace.pickups.filter((p) => p.owner === actor && ACTIVE.includes(p.status));

function number(value, label, low, high) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    throw new DomainError(`${label} must be a number from ${low} to ${high}.`);
  }
  return value;
}

function requireDrive(workspace) {
  // Public demo links are editable by everyone and carry no identities, so they never carry positions.
  if (!workspace.access) throw new DomainError('Live location needs a private drive.', 403);
}

async function writeWithRetry(store, id, build) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await store.get(id);
    // An expired item that DynamoDB has not reaped yet reads as missing but still blocks a fresh insert.
    if (!current) await store.remove(id);
    const next = { ...build(current), version: (current?.version ?? 0) + 1 };
    if (await store.put(id, next, current?.version)) return next;
  }
  throw new DomainError('Another update arrived first. Try again.', 409);
}

export async function shareLocation(store, id, workspace, member, body, now) {
  requireDrive(workspace);
  if (member.role !== 'volunteer') throw new DomainError('Only a volunteer on a trip can share a location.', 403);
  const state = body.state;
  if (!STATES.includes(state)) throw new DomainError('Choose sharing, paused or stopped.');
  const key = keyFor(id, member.actor);
  if (state === 'stopped') {
    await store.remove(key);
    return { state: 'stopped' };
  }
  if (!activeTrips(workspace, member.actor).length) {
    await store.remove(key);
    throw new DomainError('Location sharing is only available during an active trip.', 409);
  }
  const fix = state === 'sharing' ? {
    lat: Number(number(body.lat, 'Latitude', -90, 90).toFixed(5)),
    lon: Number(number(body.lon, 'Longitude', -180, 180).toFixed(5)),
    ...(body.accuracy !== undefined && { accuracy: Math.round(number(body.accuracy, 'Accuracy', 0, 100000)) }),
  } : {};
  const saved = await writeWithRetry(store, key, (current) => {
    if (state === 'sharing' && body.consent !== true && !current?.consentAt) {
      throw new DomainError('Confirm that you agree to share your location.');
    }
    return { actor: member.actor, state, at: now, consentAt: current?.consentAt ?? now, ...fix };
  });
  return { state: saved.state, at: saved.at };
}

export async function readLocations(store, id, workspace, member, now) {
  requireDrive(workspace);
  if (!['coordinator', 'volunteer'].includes(member.role)) throw new DomainError('Your invite does not allow this action.', 403);
  const actors = new Map();
  for (const p of workspace.pickups.filter((row) => ACTIVE.includes(row.status) && row.owner)) {
    if (member.role === 'volunteer' && p.owner !== member.actor) continue;
    if (!actors.has(p.owner)) actors.set(p.owner, { volunteer: p.volunteer, pickupIds: [] });
    actors.get(p.owner).pickupIds.push(p.id);
  }
  const locations = await Promise.all([...actors].map(async ([actor, trip]) => {
    const record = await store.get(keyFor(id, actor));
    const age = record ? Math.max(0, Math.round((Date.parse(now) - Date.parse(record.at)) / 1000)) : null;
    if (!record || age > KEEP_SECONDS) return { actor, ...trip, state: 'off' };
    return { actor, ...trip, state: record.state, at: record.at, ageSeconds: age, stale: record.state === 'sharing' && age > STALE_SECONDS,
      ...(record.state === 'sharing' && { lat: record.lat, lon: record.lon, accuracy: record.accuracy }) };
  }));
  return { checkedAt: now, staleAfterSeconds: STALE_SECONDS, locations };
}

// Stop sharing for every volunteer whose last active trip ended in this change.
export async function clearEnded(store, id, before, after) {
  const was = new Set(before.pickups.filter((p) => ACTIVE.includes(p.status) && p.owner).map((p) => p.owner));
  for (const actor of was) {
    if (!activeTrips(after, actor).length) await store.remove(keyFor(id, actor));
  }
}
