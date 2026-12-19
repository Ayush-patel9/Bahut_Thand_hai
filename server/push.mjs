// Web Push delivery. Three modes, chosen by environment:
//   VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY + VAPID_SUBJECT  real Web Push with VAPID (production)
//   WARMROUTE_PUSH=mock                                  no network. Deliveries are recorded in `outbox` (local and CI)
//   neither                                              push is off. The in-app notification centre still works
import webpush from 'web-push';

// Subscriptions may only point at the push services run by the browser vendors. The server makes this request,
// so an open endpoint field would let a member aim it at any host.
const SERVICES = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const MOCK_HOST = 'push.mock.test';

export const outbox = [];
let mockKeys;

export function pushMode(env = process.env) {
  if (env.WARMROUTE_PUSH === 'mock') return 'mock';
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) return 'vapid';
  return 'off';
}

export function publicKey(env = process.env) {
  const mode = pushMode(env);
  if (mode === 'vapid') return env.VAPID_PUBLIC_KEY;
  if (mode === 'mock') return (mockKeys ??= webpush.generateVAPIDKeys()).publicKey;
  return null;
}

export function cleanSubscription(value, env = process.env) {
  const bad = () => { throw Object.assign(new Error('This browser sent an unusable push subscription.'), { status: 400 }); };
  if (!value || typeof value !== 'object') bad();
  const { endpoint, keys } = value;
  if (typeof endpoint !== 'string' || endpoint.length > 700) bad();
  let url;
  try { url = new URL(endpoint); } catch { bad(); }
  const mock = pushMode(env) === 'mock' && url.hostname === MOCK_HOST;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      (!mock && !SERVICES.some((pattern) => pattern.test(url.hostname)))) bad();
  const base64url = /^[A-Za-z0-9_-]+={0,2}$/;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' ||
      keys.p256dh.length > 140 || keys.auth.length > 40 || !base64url.test(keys.p256dh) || !base64url.test(keys.auth)) bad();
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// Returns { ok } or { gone } when the push service says the subscription no longer exists.
export async function sendPush(subscription, payload, env = process.env) {
  const mode = pushMode(env);
  if (mode === 'off') return { ok: false };
  if (mode === 'mock') {
    if (subscription.endpoint.includes('/gone')) return { gone: true };
    outbox.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
    return { ok: true };
  }
  try {
    await webpush.sendNotification(subscription, payload, {
      TTL: 3600, urgency: 'high', timeout: 8000,
      vapidDetails: { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
    });
    return { ok: true };
  } catch (error) {
    if ([404, 410].includes(error.statusCode)) return { gone: true };
    console.error('Push delivery failed:', error.statusCode ?? error.name);
    return { ok: false };
  }
}
