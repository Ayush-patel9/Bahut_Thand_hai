// Isolated browser check for receipt corrections and incident reports on a throwaway local demo drive.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-incidents-'));
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  const [line] = await once(server.stdout, 'data');
  const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const make = async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  };
  const btn = (p, name) => p.getByRole('button', { name, exact: true });
  const click = (p, name) => btn(p, name).click();
  const txt = (p, text) => p.getByText(text, { exact: true });
  const field = (p, name) => p.getByLabel(name);
  const row = (p, text) => p.locator('li').filter({ hasText: text }).first();
  const api = (p) => url + '/api/workspaces/' + p.url().split('workspace=')[1];
  const read = async (p) => (await (await fetch(api(p))).json()).workspace;
  // Set WARMROUTE_SHOTS=/some/dir to keep screenshots of each checked view.
  const shot = async (p, name) => process.env.WARMROUTE_SHOTS && p.screenshot({ path: join(process.env.WARMROUTE_SHOTS, name.replaceAll(' ', '-') + '.png') });
  const fits = (p, name) => shot(p, name).then(() => p.evaluate(() => document.body.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('dialog')].every((d) => d.scrollWidth <= d.clientWidth + 1))).then((ok) => assert.ok(ok, 'overflow: ' + name));

  const p = await make(1280);
  await p.goto(url + '/?new=demo');
  await txt(p, 'Delivery plan').waitFor();
  await click(p, 'Pickups');
  const jar = '12 blankets';

  // A short receipt: 9 of 12 blankets accepted.
  await click(row(p, jar), 'Record delivery');
  await p.locator('dialog input[type=number]').fill('9');
  await p.getByLabel(/I checked the handoff/).check();
  await click(p, 'Save delivery');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await txt(p, '9 of 12 received').waitFor();

  // Report the three missing blankets, then keyboard-escape an empty dialog.
  await click(row(p, jar), 'Report a problem');
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await click(row(p, jar), 'Report a problem');
  assert.equal(await field(p, 'Items affected').inputValue(), '3');
  assert.equal(await field(p, 'Items affected').getAttribute('max'), '3');
  await field(p, 'Describe it').fill('Three bundles stayed in the van');
  await fits(p, 'report dialog');
  await click(p, 'File report');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await txt(p, '3 under review in an incident report').waitFor();
  assert.equal(await btn(p, 'Report a problem').count(), 0, 'every unreceived unit is already reported');
  assert.equal(await btn(row(p, jar), 'Record return').count(), 0, 'reported units cannot be returned directly');

  // Dashboard filter by status.
  await click(p, 'Incidents');
  await txt(p, 'Missing · 3 blankets').waitFor();
  await p.getByRole('button', { name: /^Reported/ }).click();
  assert.equal(await p.getByRole('button', { name: /^Reported/ }).getAttribute('aria-pressed'), 'true');
  await click(p, 'Start investigating');
  await p.getByRole('button', { name: /^Investigating/ }).click();
  await txt(p, 'Missing · 3 blankets').waitFor();
  await p.getByRole('button', { name: /^Resolved/ }).click();
  await p.getByText('No matching reports').waitFor();
  await p.getByRole('button', { name: /^Investigating/ }).click();

  await fits(p, 'incidents desktop');
  // Resolve: one returned, one written off, one confirmed received.
  await click(p, 'Resolve');
  await field(p, 'Returned to the collection point').fill('1');
  await field(p, 'Written off').fill('1');
  await field(p, 'Confirmed received by the shelter').fill('2');
  await p.getByText('1 too many assigned').waitFor();
  assert.ok(await btn(p, 'Resolve report').isDisabled());
  await field(p, 'Confirmed received by the shelter').fill('1');
  await p.getByText('0 still missing').waitFor();
  await field(p, 'Resolution note').fill('Driver returned one and the shelter found one');
  await p.getByLabel(/physically back/).check();
  await p.getByLabel(/shelter confirmed it received/).check();
  await fits(p, 'resolve dialog');
  await click(p, 'Resolve report');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  const resolved = await read(p);
  const pickup = resolved.pickups.find((x) => x.quantity === 12 && x.receipt);
  assert.deepEqual([pickup.received, pickup.returned, pickup.writtenOff, pickup.unaccounted, pickup.disputed], [10, 1, 1, 0, 0]);
  assert.equal(pickup.receipt.accepted, 9, 'original receipt survives');
  assert.equal(resolved.incidents[0].status, 'resolved');
  assert.equal(resolved.stock.find((s) => s.id === 's3').available, 25, 'only the physically returned blanket rejoined stock');
  assert.equal(resolved.requests.find((r) => r.id === 'n3').delivered, 10);
  await p.getByRole('button', { name: /^Resolved/ }).click();
  await p.getByText(/Available stock 24 → 25/).waitFor();

  // Archive the resolved report from the keyboard, find it under Archived with its resolution, then restore it.
  const balances = (w) => JSON.stringify([w.stock, w.requests.map((r) => r.remaining), w.pickups]);
  const beforeArchive = balances(await read(p));
  await p.getByRole('button', { name: /^Archive the missing report/ }).focus();
  await p.keyboard.press('Enter');
  await p.getByText('Report archived.').waitFor();
  await p.getByText('No matching reports').waitFor();
  await p.getByRole('button', { name: /^Archived/ }).click();
  await p.getByText(/Available stock 24 → 25/).waitFor();
  await p.getByText(/^Archived/).first().waitFor();
  const archived = await read(p);
  assert.ok(archived.incidents[0].archivedAt);
  assert.equal(balances(archived), beforeArchive, 'archiving a report changes no balance');
  await fits(p, 'archived incidents');
  await p.getByRole('button', { name: /^Restore the missing report/ }).click();
  await p.getByText('Report restored.').waitFor();
  await p.getByText('No archived reports').waitFor();
  assert.equal((await read(p)).incidents[0].archivedAt, undefined);

  // Correction with two browsers: the second editor loses on a stale receipt.
  const b = await make(360);
  await b.goto(p.url());
  await txt(b, 'Delivery plan').waitFor();
  await click(b, 'Open navigation');
  await click(b, 'Pickups');
  await click(row(b, jar), 'Correct receipt');
  await field(b, 'Items the shelter accepted').fill('7');
  await field(b, 'Reason for the correction').fill('Shelter recounted the load');

  await click(p, 'Pickups');
  await click(row(p, jar), 'Correct receipt');
  await p.locator('dialog').getByText('Original receipt', { exact: true }).waitFor();
  await field(p, 'Items the shelter accepted').fill('8');
  await field(p, 'Reason for the correction').fill('Two bundles were wet');
  await p.getByLabel('Inspection result').selectOption('Damaged');
  await fits(p, 'correction dialog');
  await click(p, 'Save correction');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  const corrected = (await read(p)).pickups.find((x) => x.id === pickup.id);
  assert.deepEqual([corrected.received, corrected.receiptRevision, corrected.receiptHistory.length], [8, 2, 2]);
  assert.equal(corrected.receipt.accepted, 9);
  assert.equal(corrected.receiptCondition, 'Damaged');

  await fits(b, 'mobile correction dialog');
  await click(b, 'Save correction');
  await b.getByText(/changed by someone else/).waitFor();
  assert.equal((await read(b)).pickups.find((x) => x.id === pickup.id).received, 8, 'the stale correction wrote nothing');
  await b.reload();
  await click(b, 'Open navigation');
  await click(b, 'Incidents');
  await txt(b, 'Missing · 3 blankets').waitFor();
  await fits(b, 'mobile incidents');

  await click(p, 'Pickups');
  await fits(p, 'pickups after corrections');
  await click(p, 'Activity');
  await p.getByText(/corrected the receipt/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: receipt corrections and incident reports in two browsers');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
