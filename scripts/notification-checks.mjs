// Isolated browser check for the notification centre, preferences, phone alerts and the reminder scheduler.
// Runs in mock push mode, so no push service, VAPID key or cloud account is needed.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-notify-'));
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0', WARMROUTE_PUSH: 'mock', WARMROUTE_SWEEP_MS: '400' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  const [line] = await once(server.stdout, 'data');
  const url = 'http://localhost:' + String(line).match(/127\.0\.0\.1:(\d+)/)[1];
  const post = async (path, body, key) => {
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) }, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  const { id, key: coordinator } = await post('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const notes = async (key) => (await (await fetch(url + path + '/notifications', { headers: { authorization: 'Bearer ' + key } })).json()).notifications;
  const version = async () => (await (await fetch(url + path, { headers: { authorization: 'Bearer ' + coordinator } })).json()).workspace.version;
  const act = async (key, type, fields) => {
    const result = await post(path + '/actions', { id: randomUUID(), type, planVersion: await version(), ...fields }, key);
    assert.equal(result.status, 200, `${type}: ${result.error}`);
  };
  const volunteer = randomUUID(), shelter = randomUUID(), stockId = randomUUID(), requestId = randomUUID();
  await act(coordinator, 'add-stock', { id: stockId, name: 'North depot', area: 'Civil Lines', item: 'Blankets', quantity: 30, inspected: true });
  await act(coordinator, 'add-request', { id: requestId, name: 'Yamuna Night Shelter', area: 'Kashmere Gate', item: 'Blankets', quantity: 30, priority: 'High', neededBy: new Date(Date.now() + 4 * 3600000).toISOString() });
  await act(coordinator, 'invite', { key: volunteer, inviteRole: 'volunteer' });
  await act(coordinator, 'invite', { key: shelter, inviteRole: 'shelter', scope: requestId });

  const open = async (key, { grant = true, width = 1280 } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, ...(grant && { permissions: ['notifications'] }) });
    await context.addInitScript(([workspace, token]) => {
      sessionStorage.setItem('access-' + workspace, token);
      // Headless Chrome cannot reach a real push service, so give the page a stand-in subscription.
      let current = null;
      const fake = { getSubscription: async () => current,
        subscribe: async () => (current = { endpoint: 'https://push.mock.test/send/' + Math.random().toString(36).slice(2),
          toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }; },
          unsubscribe: async () => { current = null; return true; } }) };
      Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => fake, configurable: true });
    }, [id, key]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url + '/#workspace=' + id);
    return page;
  };
  const nav = (page) => page.getByRole('button', { name: /^Notifications/ }).first();

  // The volunteer claims a pickup that is due in ten minutes. The scheduler should remind them exactly once.
  const v = await open(volunteer);
  await nav(v).waitFor();
  await v.evaluate(() => navigator.serviceWorker.ready);
  await nav(v).click();
  await v.getByText('No notifications yet.').waitFor();
  assert.equal((await notes(volunteer)).unread, 0);
  await v.getByRole('button', { name: 'Turn on phone alerts' }).click();
  await v.getByText('Phone alerts are on for this device.').waitFor();
  assert.equal((await notes(volunteer)).push.devices, 1);
  await v.getByRole('button', { name: 'Turn off on this device' }).waitFor();

  await act(volunteer, 'claim', { stockId, requestId, quantity: 30, capacity: 30, volunteer: 'Ananya', pickupBy: new Date(Date.now() + 10 * 60000).toISOString() });
  for (let i = 0; i < 30 && (await notes(volunteer)).items.length === 0; i++) await new Promise((r) => setTimeout(r, 300));
  assert.equal((await notes(volunteer)).items.length, 1, 'the scheduler sent a reminder');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await notes(volunteer)).items.length, 1, 'repeated scheduler runs send nothing more');

  // A closed app: reopen in a fresh page and find the reminder waiting.
  const again = await open(volunteer);
  await again.getByRole('button', { name: /^Notifications 1 unread$|^Notifications1$/ }).waitFor();
  await nav(again).click();
  await again.getByText('Pickup deadline soon').waitFor();
  await again.getByText('1 unread').waitFor();
  await again.getByRole('button', { name: 'Mark read', exact: true }).click();
  await again.getByText('All caught up').waitFor();
  await again.getByRole('button', { name: 'Mark unread', exact: true }).click();
  await again.getByText('1 unread').waitFor();
  await again.getByRole('button', { name: 'Mark all as read' }).click();
  await again.getByText('All caught up').waitFor();
  if (process.env.WARMROUTE_SHOTS) await again.screenshot({ path: join(process.env.WARMROUTE_SHOTS, 'notifications-volunteer.png') });

  // Preferences: muting deadline reminders is saved on the server.
  await again.getByLabel('Pickup deadlines').uncheck();
  for (let i = 0; i < 20 && (await notes(volunteer)).categories.find((c) => c.key === 'deadlines').enabled; i++) await new Promise((r) => setTimeout(r, 150));
  assert.equal((await notes(volunteer)).categories.find((c) => c.key === 'deadlines').enabled, false);
  await again.getByRole('button', { name: 'Clear read' }).click();
  await again.getByText('No notifications yet.').waitFor();

  // The shelter sees its own role's choices, none of the volunteer's alerts, and hears when its items are collected.
  const s = await open(shelter);
  await nav(s).click();
  await s.getByLabel('Delivery confirmations').waitFor();
  assert.equal(await s.getByLabel('Pickup deadlines').count(), 0, 'shelters have no deadline reminders');
  assert.equal(await s.getByText('Pickup deadline soon').count(), 0);
  await act(volunteer, 'collect', { targetId: (await (await fetch(url + path, { headers: { authorization: 'Bearer ' + volunteer } })).json()).workspace.pickups[0].id });
  await s.reload();
  await nav(s).click();
  await s.getByText('Items are on the way').waitFor();

  // Permission refused: nothing is subscribed, the centre still works and says why.
  const denied = await open(shelter, { grant: false });
  await nav(denied).click();
  await denied.getByRole('button', { name: 'Turn on phone alerts' }).click();
  await denied.getByText(/blocked/).first().waitFor();
  assert.equal((await notes(shelter)).push.devices, 0);

  // Mobile layout and demo drives.
  await s.setViewportSize({ width: 390, height: 844 });
  assert.ok(await s.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const demo = await browser.newPage();
  await demo.goto(url + '/?new=demo');
  await demo.getByRole('button', { name: 'Dispatch', exact: true }).first().waitFor();
  assert.equal(await demo.getByRole('button', { name: /^Notifications/ }).count(), 0, 'the public demo has no notification centre');
  assert.deepEqual(errors, []);
  console.log('PASS notification centre, preferences, closed-app reminders, scheduler idempotence, denied permission and role scoping');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
