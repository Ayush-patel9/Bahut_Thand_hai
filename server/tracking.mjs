// Voluntary live location for active trips.
// Positions are stored apart from the workspace document, one item per volunteer, holding only the latest fix.
// There is no history. An item is removed when sharing stops, when the trip ends and after a short expiry.
import { DomainError } from './domain.mjs';

export const STALE_SECONDS = 90;
const KEEP_SECONDS = 900;
const ACTIVE = ['claimed', 'in_transit', 'return_due'];
const STATES = ['sharing', 'paused', 'stopped'];
const keyFor = (id, actor) => `loc:${id}:${actor}`;

const active = (pickup, now) => ACTIVE.includes(pickup.status) &&
  !(pickup.status === 'claimed' && pickup.expiresAt && pickup.expiresAt <= now);
const tripRoot = (pickup) => pickup.revision?.rootId ?? pickup.id;
export const activeTrips = (workspace, actor, now = new Date().toISOString()) =>
  workspace.pickups.filter((p) => p.owner === actor && active(p, now));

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
  const tripRoots = [...new Set(activeTrips(workspace, member.actor, now).map(tripRoot))];
  if (!tripRoots.length) {
    throw new DomainError('Location sharing is only available during an active trip.', 409);
  }
  const fix = state === 'sharing' ? {
    lat: Number(number(body.lat, 'Latitude', -90, 90).toFixed(5)),
    lon: Number(number(body.lon, 'Longitude', -180, 180).toFixed(5)),
    ...(body.accuracy !== undefined && { accuracy: Math.round(number(body.accuracy, 'Accuracy', 0, 100000)) }),
  } : {};
  const saved = await writeWithRetry(store, key, (current) => {
    const hadConsent = current?.consentAt && (!current.tripRoots || current.tripRoots.some((root) => tripRoots.includes(root)));
    if (state === 'sharing' && body.consent !== true && !hadConsent) {
      throw new DomainError('Confirm that you agree to share your location.');
    }
    return { actor: member.actor, state, at: now, tripRoots,
      ...(hadConsent ? { consentAt: current.consentAt } : body.consent === true && { consentAt: now }), ...fix };
  });
  return { state: saved.state, at: saved.at };
}

export async function readLocations(store, id, workspace, member, now) {
  requireDrive(workspace);
  if (!['coordinator', 'volunteer'].includes(member.role)) throw new DomainError('Your invite does not allow this action.', 403);
  const actors = new Map();
  const allowed = new Set(workspace.access.filter((entry) => entry.role === 'volunteer' && !entry.disabled).map((entry) => entry.actor));
  for (const p of workspace.pickups.filter((row) => allowed.has(row.owner) && active(row, now))) {
    if (member.role === 'volunteer' && p.owner !== member.actor) continue;
    if (!actors.has(p.owner)) actors.set(p.owner, { volunteer: p.volunteer, pickups: [] });
    actors.get(p.owner).pickups.push(p);
  }
  const locations = await Promise.all([...actors].map(async ([actor, { volunteer, pickups }]) => {
    const trip = { volunteer, pickupIds: pickups.map((pickup) => pickup.id) };
    const record = await store.get(keyFor(id, actor));
    const age = record ? Math.max(0, Math.round((Date.parse(now) - Date.parse(record.at)) / 1000)) : null;
    if (!record || age > KEEP_SECONDS || (record.tripRoots && !pickups.some((pickup) => record.tripRoots.includes(tripRoot(pickup))))) {
      return { actor, ...trip, state: 'off' };
    }
    return { actor, ...trip, state: record.state, at: record.at, ageSeconds: age, stale: record.state === 'sharing' && age > STALE_SECONDS,
      ...(record.state === 'sharing' && { lat: record.lat, lon: record.lon, accuracy: record.accuracy }) };
  }));
  return { checkedAt: now, staleAfterSeconds: STALE_SECONDS, locations };
}

// Stop sharing for every volunteer whose last active trip ended in this change.
export async function clearEnded(store, id, before, after) {
  const was = new Set(before.pickups.filter((p) => ACTIVE.includes(p.status) && p.owner).map((p) => p.owner));
  await Promise.all([...was].map(async (actor) => {
    const allowed = after.access?.some((entry) => entry.actor === actor && !entry.disabled);
    if (allowed && activeTrips(after, actor).length) return;
    try {
      await store.remove(keyFor(id, actor));
    } catch (error) {
      // Location cleanup follows the committed write. A storage failure must not turn a saved action into a failure.
      console.error('Location cleanup failed:', error.name);
    }
  }));
}
