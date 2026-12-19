// Isolated browser check for live volunteer tracking on a throwaway private drive.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-tracking-'));
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  const [line] = await once(server.stdout, 'data');
  const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const post = async (path, body, key) => {
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) }, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  const { id, key: coordinator } = await post('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const read = async (key) => (await (await fetch(url + path, { headers: { authorization: 'Bearer ' + key } })).json()).workspace;
  const act = async (key, type, fields) => {
    const { version } = await read(key);
    const result = await post(path + '/actions', { id: randomUUID(), type, planVersion: version, ...fields }, key);
    assert.equal(result.status, 200, `${type}: ${result.error}`);
  };
  const volunteer = randomUUID(), shelter = randomUUID();
  const stockId = randomUUID(), requestId = randomUUID();
  const future = new Date(Date.now() + 3 * 3600000).toISOString();
  await act(coordinator, 'add-stock', { id: stockId, name: 'North depot', area: 'Civil Lines', item: 'Blankets', quantity: 30, inspected: true, mapPoint: [28.68, 77.22] });
  await act(coordinator, 'add-request', { id: requestId, name: 'Yamuna Night Shelter', area: 'Kashmere Gate', item: 'Blankets', quantity: 30, priority: 'High', neededBy: future, mapPoint: [28.66, 77.23] });
  await act(coordinator, 'invite', { key: volunteer, inviteRole: 'volunteer' });
  await act(coordinator, 'invite', { key: shelter, inviteRole: 'shelter', scope: requestId });
  await act(volunteer, 'claim', { stockId, requestId, quantity: 30, capacity: 30, volunteer: 'Ananya', pickupBy: new Date(Date.now() + 1800000).toISOString() });

  const open = async (key, { geolocation } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...(geolocation && { geolocation, permissions: ['geolocation'] }) });
    await context.addInitScript(([workspace, token]) => sessionStorage.setItem('access-' + workspace, token), [id, key]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://router.project-osrm.org/**', (route) => route.fulfill({ json: { routes: [{ duration: 780 }] } }));
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await page.goto(url + '/#workspace=' + id);
    await page.getByRole('button', { name: 'Dispatch', exact: true }).first().click();
    return page;
  };

  // Shelters cannot see a Live volunteers panel or the endpoint.
  const shelterPage = await open(shelter);
  await shelterPage.getByText('Route planner').waitFor();
  assert.equal(await shelterPage.getByText('Live volunteers').count(), 0);
  assert.equal(await shelterPage.getByText('Share my live location').count(), 0);
  assert.equal((await fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + shelter } })).status, 403);

  // Volunteer: nothing is shared until consent is given and sharing starts.
  const v = await open(volunteer, { geolocation: { latitude: 28.6702, longitude: 77.2205, accuracy: 15 } });
  await v.getByText('Share my live location').waitFor();
  const start = v.getByRole('button', { name: 'Start sharing', exact: true });
  assert.ok(await start.isDisabled(), 'sharing needs consent');
  assert.equal((await (await fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + coordinator } })).json()).locations[0].state, 'off');
  await v.getByLabel(/I agree to share my location/).check();
  await v.route(`**${path}/location`, async (route) => {
    if (route.request().method() === 'POST') await route.abort();
    else await route.continue();
  });
  await start.click();
  await v.getByText('Location update pending. It will retry when connected.').waitFor();
  await v.unroute(`**${path}/location`);
  await v.evaluate(() => window.dispatchEvent(new Event('online')));
  await v.getByText('Sharing your location with coordinators.').waitFor();
  assert.ok(await v.getByRole('button', { name: 'Pause', exact: true }).isVisible());

  // Coordinator sees the position, an arrival estimate and the destination.
  const c = await open(coordinator);
  const panel = c.locator('.live-trips');
  await panel.getByText('Ananya').waitFor();
  await panel.getByText(/Near 28\.670, 77\.22\d/).waitFor();
  await panel.getByText(/about 13 min by road/).waitFor();
  await panel.getByText(/To North depot/).waitFor();
  const map = panel.getByRole('region', { name: 'Live trip map' });
  await map.getByRole('button', { name: 'Ananya (volunteer)' }).waitFor();
  await map.getByRole('button', { name: 'Pickup: North depot' }).waitFor();
  await map.getByRole('button', { name: 'Shelter: Yamuna Night Shelter' }).waitFor();
  await c.screenshot({ path: process.env.WARMROUTE_SHOTS ? join(process.env.WARMROUTE_SHOTS, 'live-volunteers.png') : undefined });

  // An estimate past the pickup cutoff is flagged before the deadline actually passes.
  await c.route('https://router.project-osrm.org/**', (route) => route.fulfill({ json: { routes: [{ duration: 2400 }] } }));
  await c.reload();
  await c.getByRole('button', { name: 'Dispatch', exact: true }).first().click();
  await c.locator('.live-trips').getByText('Estimated to miss the pickup cutoff').waitFor();

  // The road service is unavailable: a labelled straight-line estimate replaces it.
  await c.route('https://router.project-osrm.org/**', (route) => route.abort());
  await c.reload();
  await c.getByRole('button', { name: 'Dispatch', exact: true }).first().click();
  await c.locator('.live-trips').getByText(/straight-line estimate/).waitFor();

  // A stale position is flagged and its estimates stop.
  await c.route(`**${path}/location`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.locations.forEach((row) => { row.stale = true; row.ageSeconds = 130; });
    await route.fulfill({ response, json: body });
  });
  await c.reload();
  await c.getByRole('button', { name: 'Dispatch', exact: true }).first().click();
  await c.locator('.live-trips').getByText('⚠ stale').waitFor();
  await c.locator('.live-trips').getByText(/Estimates are paused/).waitFor();
  await c.unroute(`**${path}/location`);

  // Pause removes the coordinates from what coordinators can read.
  await v.getByRole('button', { name: 'Pause', exact: true }).click();
  await v.getByText('Paused. Coordinators see no position.').waitFor();
  let state = (await (await fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + coordinator } })).json()).locations[0];
  assert.deepEqual([state.state, state.lat], ['paused', undefined]);

  // Stop deletes it.
  await v.getByRole('button', { name: 'Stop sharing', exact: true }).click();
  await v.getByText('Stopped. Your last position was deleted.').waitFor();
  state = (await (await fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + coordinator } })).json()).locations[0];
  assert.equal(state.state, 'off');

  // Denied browser permission shares nothing.
  const denied = await open(volunteer);
  await denied.getByLabel(/I agree to share my location/).check();
  await denied.getByRole('button', { name: 'Start sharing', exact: true }).click();
  await denied.getByText(/permission was denied|unavailable/).waitFor();
  state = (await (await fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + coordinator } })).json()).locations[0];
  assert.equal(state.state, 'off');

  // Leaving Dispatch stops sharing even when the volunteer does not press Stop sharing.
  await v.getByLabel(/I agree to share my location/).check();
  await start.click();
  await v.getByText('Sharing your location with coordinators.').waitFor();
  await v.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Overview', exact: true }).click();
  const locations = () => fetch(url + path + '/location', { headers: { authorization: 'Bearer ' + coordinator } }).then(r=>r.json());
  for (let attempt = 0; (await locations()).locations[0].state !== 'off' && attempt < 20; attempt++) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal((await locations()).locations[0].state, 'off');
  await v.getByRole('button', { name: 'Dispatch', exact: true }).first().click();

  // Mobile layout keeps both panels inside the viewport.
  await v.setViewportSize({ width: 390, height: 844 });
  assert.ok(await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('PASS live location consent, reconnect, trip markers, delay flag, estimate fallback, stale flag, pause, stop and role limits');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
