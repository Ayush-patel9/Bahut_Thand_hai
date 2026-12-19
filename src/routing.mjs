// Route estimates for live trips. Pure helpers so they can be tested without a browser.
import { t } from './i18n.mjs';
const RADIUS_KM = 6371;
const FALLBACK_KMH = 22;

export function distanceKm([lat1, lon1], [lat2, lon2]) {
  const rad = (d) => d * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Straight-line fallback when the road service is unreachable. It is labelled as such in the interface.
export function straightLineSeconds(from, to) {
  return Math.round(distanceKm(from, to) * 1.35 / FALLBACK_KMH * 3600);
}

// Where a pickup is heading next: the collection point before pickup, the shelter in transit, the depot for a return.
export function destination(workspace, pickup) {
  if (pickup.status === 'claimed') return workspace.stock.find((s) => s.id === pickup.stockId);
  if (pickup.status === 'in_transit') return workspace.requests.find((r) => r.id === pickup.requestId);
  if (pickup.status === 'return_due') return workspace.stock.find((s) => s.id === pickup.stockId);
  return undefined;
}

// Stops of a proposed revision in driving order: keep (original shelter), send (alternate shelter), back (return to the depot).
export function proposedStops(workspace, proposal) {
  const order = ['keep', 'send', 'back'];
  return (proposal?.legs ?? []).slice().sort((a, b) => order.indexOf(a.leg) - order.indexOf(b.leg)).map((leg) =>
    leg.leg === 'back' ? workspace.stock.find((s) => s.id === leg.stockId) ?? null : workspace.requests.find((r) => r.id === leg.requestId));
}

export const osrmUrl = (points) => 'https://router.project-osrm.org/route/v1/driving/' +
  points.map(([lat, lon]) => `${lon.toFixed(5)},${lat.toFixed(5)}`).join(';') + '?overview=false';

export function parseOsrm(data) {
  const seconds = data?.routes?.[0]?.duration;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
}

export async function roadSeconds(points, fetcher = fetch) {
  try {
    const response = await fetcher(osrmUrl(points), { signal: AbortSignal.timeout(8000) });
    const seconds = parseOsrm(await response.json());
    if (seconds !== null) return { seconds, source: 'road' };
  } catch { /* fall through to the straight-line estimate */ }
  let seconds = 0;
  for (let i = 1; i < points.length; i++) seconds += straightLineSeconds(points[i - 1], points[i]);
  return { seconds, source: 'straight' };
}

export function ageLabel(seconds) {
  if (seconds < 60) return t('{count}s ago', { count: seconds });
  if (seconds < 3600) return t('{count} min ago', { count: Math.round(seconds / 60) });
  return t('{count} h ago', { count: Math.round(seconds / 3600) });
}
