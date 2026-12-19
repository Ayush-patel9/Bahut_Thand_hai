import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSubscription, outbox, publicKey, pushMode, sendPush } from './push.mjs';

const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

test('push mode follows the environment and secrets stay out of it by default', () => {
  assert.equal(pushMode({}), 'off');
  assert.equal(publicKey({}), null);
  assert.equal(pushMode({ WARMROUTE_PUSH: 'mock' }), 'mock');
  assert.match(publicKey({ WARMROUTE_PUSH: 'mock' }), /^[A-Za-z0-9_-]{80,}$/);
  assert.equal(pushMode({ VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' }), 'off', 'all three VAPID values are required');
  const vapid = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:team@example.org' };
  assert.equal(pushMode(vapid), 'vapid');
  assert.equal(publicKey(vapid), 'pub');
  assert.equal(pushMode({ ...vapid, VAPID_PRIVATE_KEY: '' }), 'off');
});

test('subscriptions may only point at browser push services', () => {
  const env = { WARMROUTE_PUSH: 'mock' };
  for (const host of ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-par02p.notify.windows.com']) {
    assert.equal(cleanSubscription({ endpoint: `https://${host}/x`, keys }, env).endpoint, `https://${host}/x`);
  }
  for (const endpoint of ['https://fcm.googleapis.com.evil.test/x', 'https://evilfcm.googleapis.com.example/x', 'https://localhost/x', 'ftp://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com/x#fragment']) {
    assert.throws(() => cleanSubscription({ endpoint, keys }, env), /unusable/, endpoint);
  }
  assert.throws(() => cleanSubscription({ endpoint: 'https://push.mock.test/x', keys }, {}), /unusable/, 'the mock host only exists in mock mode');
});

test('mock delivery records the payload and reports expired devices', async () => {
  outbox.length = 0;
  const env = { WARMROUTE_PUSH: 'mock' };
  assert.deepEqual(await sendPush({ endpoint: 'https://push.mock.test/a', keys }, JSON.stringify({ title: 't' }), env), { ok: true });
  assert.deepEqual(outbox.map((m) => m.payload.title), ['t']);
  assert.deepEqual(await sendPush({ endpoint: 'https://push.mock.test/gone', keys }, '{}', env), { gone: true });
  assert.deepEqual(await sendPush({ endpoint: 'https://push.mock.test/a', keys }, '{}', {}), { ok: false }, 'off sends nothing');
  assert.equal(outbox.length, 1);
});
