// Isolated browser check for shelter and volunteer directories, deactivation and reassignment.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-directory-'));
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0', WARMROUTE_SWEEP_MS: '0' },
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
  const read = async (key) => (await fetch(url + path, { headers: { authorization: 'Bearer ' + key } })).json();
  const send = async (key, type, fields) => post(path + '/actions', { id: randomUUID(), type, planVersion: (await read(coordinator)).workspace.version, ...fields }, key);
  const stockId = randomUUID(), requestId = randomUUID();
  const ok = async (key, type, fields) => { const r = await send(key, type, fields); assert.equal(r.status, 200, `${type}: ${r.error}`); return r; };
  await ok(coordinator, 'add-stock', { id: stockId, name: 'North depot', area: 'Civil Lines', item: 'Blankets', quantity: 40, inspected: true });
  await ok(coordinator, 'add-request', { id: requestId, name: 'Yamuna Night Shelter', area: 'Kashmere Gate', item: 'Blankets', quantity: 40, priority: 'High', neededBy: new Date(Date.now() + 5 * 3600000).toISOString() });

  const open = async (key, width = 1280) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addInitScript(([workspace, token]) => sessionStorage.setItem('access-' + workspace, token), [id, key]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url + '/#workspace=' + id);
    return page;
  };
  const btn = (p, name) => p.getByRole('button', { name, exact: true });

  const c = await open(coordinator);
  await btn(c, 'People & shelters').first().click();
  await c.getByText('No volunteers yet').waitFor();

  // Invite two volunteers from the directory. The private link appears once.
  const invite = async (name, transport, capacity) => {
    await btn(c, 'Invite a volunteer').first().click();
    const dlg = c.locator('dialog');
    await dlg.getByLabel('Name', { exact: true }).fill(name);
    await dlg.getByLabel('Transport').selectOption(transport);
    await dlg.getByLabel('Carrying capacity (items)').fill(String(capacity));
    await btn(dlg, 'Create invitation').click();
    const link = await dlg.getByLabel('Volunteer invitation link').inputValue();
    await btn(c.locator('dialog'), 'Done').click();
    return link.split('&key=')[1];
  };
  const asha = await invite('Asha', 'Van', 60);
  const bilal = await invite('Bilal', 'Bicycle', 15);
  const chitra = await invite('Chitra', 'Car', 60);
  await c.getByText('3 of 3 volunteers').waitFor();

  // Shelters: add, verify, search and filter.
  await c.getByRole('tab', { name: 'Shelters (0)' }).click();
  await btn(c, 'Add a shelter').first().click();
  await c.locator('dialog').getByLabel('Shelter name').fill('Yamuna Night Shelter');
  await c.locator('dialog').getByLabel('Locality').fill('Kashmere Gate');
  await c.locator('dialog').getByLabel('Capacity (people)').fill('80');
  await c.locator('dialog').getByLabel('Opening hours').fill('Daily 18:00–08:00');
  await c.locator('dialog').getByLabel(/I have verified/).check();
  await btn(c.locator('dialog'), 'Add shelter').click();
  await c.locator('dialog').waitFor({ state: 'hidden' });
  await c.getByRole('heading', { name: 'Yamuna Night Shelter' }).waitFor();
  await c.locator('dt', { hasText: 'Open requests' }).waitFor();
  await c.getByLabel('Search').fill('zzz');
  await c.getByText('0 of 1 shelters').waitFor();
  await c.getByLabel('Search').fill('yamuna');
  await c.getByText('1 of 1 shelters').waitFor();
  await c.getByLabel('Verification').selectOption('no');
  await c.getByText('0 of 1 shelters').waitFor();
  await c.getByLabel('Verification').selectOption('all');
  await c.getByLabel('Search').fill('');
  await btn(c, 'Edit Yamuna Night Shelter').click();
  assert.equal(await c.locator('dialog').getByLabel('Opening hours').inputValue(), 'Daily 18:00–08:00');
  await btn(c.locator('dialog'), 'Cancel').click();
  await btn(c, 'Deactivate Yamuna Night Shelter').click();
  await c.getByText('0 of 1 shelters').waitFor();
  await c.getByLabel('Status').selectOption('inactive');
  await c.locator('.pill', { hasText: 'Deactivated' }).waitFor();
  await btn(c, 'Reactivate Yamuna Night Shelter').click();

  // A volunteer sets their profile, claims, and is later deactivated with a live load.
  const a = await open(asha);
  await btn(a, 'Dispatch').first().click();
  await a.getByText('My volunteer profile').waitFor();
  assert.equal(await a.getByLabel('Name', { exact: true }).inputValue(), 'Asha');
  await a.getByLabel('Carrying capacity (items)').fill('40');
  await btn(a, 'Save profile').click();
  await a.getByText('Profile saved.').waitFor();
  await ok(asha, 'claim', { stockId, requestId, quantity: 40, capacity: 40, volunteer: 'Asha', pickupBy: new Date(Date.now() + 3600000).toISOString() });

  await c.reload();
  await btn(c, 'People & shelters').first().click();
  await c.getByText('Active assignments').first().waitFor();
  await btn(c, 'Deactivate Asha').click();
  await c.getByText(/Deactivated with live work/).waitFor();
  await a.reload();
  await a.getByText(/paused your access/).waitFor();

  // Reassign: the small-capacity volunteer is not offered, the reservation stays unique.
  await btn(c, 'Reassign 40 Blankets for Yamuna Night Shelter').click();
  const options = await c.locator('dialog select option').allTextContents();
  assert.ok(options.some((o) => o.startsWith('Chitra')), 'a free volunteer with enough capacity is offered');
  assert.ok(!options.some((o) => o.startsWith('Bilal')), 'a bicycle carrying 15 is not offered for 40 items');
  await c.getByText(/Not offered: .*Bilal \(carries 15\)/).waitFor();
  await c.locator('dialog').getByLabel('Reason (optional)').fill('Asha fell ill');
  await btn(c.locator('dialog'), 'Reassign').click();
  await c.locator('dialog').waitFor({ state: 'hidden' });
  const after = (await read(coordinator)).workspace;
  assert.equal(after.pickups.length, 1);
  assert.equal(after.pickups[0].volunteer, 'Chitra');
  assert.equal(after.stock[0].available, 0);
  await c.getByLabel('Status').selectOption('all');
  await c.getByText('Earlier assignments (1)').waitFor();

  // Other drives and anonymous callers cannot read the directory.
  const other = await post('/api/workspaces', { mode: 'empty' });
  assert.equal((await fetch(url + path, { headers: { authorization: 'Bearer ' + other.key } })).status, 403);
  assert.equal((await fetch(url + path)).status, 403);

  // Mobile layout, and the volunteer who was reassigned can reach their load.
  await c.setViewportSize({ width: 390, height: 844 });
  assert.ok(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow on a phone');
  const ch = await open(chitra);
  await btn(ch, 'Pickups').first().click();
  await ch.getByText(/Yamuna Night Shelter/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS directories, search and filters, profile limits, deactivation with live work, reassignment and access control');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
