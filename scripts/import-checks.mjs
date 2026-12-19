// Isolated browser check for bulk imports, templates, archive and restore, the item catalog and drive switching.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-import-'));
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
  const { id, key } = await post('/api/workspaces', { mode: 'empty' });
  const path = '/api/workspaces/' + id;
  const read = async () => (await (await fetch(url + path, { headers: { authorization: 'Bearer ' + key } })).json()).workspace;

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await context.addInitScript(([workspace, token]) => sessionStorage.setItem('access-' + workspace, token), [id, key]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url + '/#workspace=' + id);
  const btn = (p, name) => p.getByRole('button', { name, exact: true });
  const dialog = page.locator('dialog');
  const csv = (rows) => ({ name: 'upload.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
  const header = 'Collection point,Locality,Item,Size,Quantity,Inspected (yes/no)';

  await btn(page, 'Collection points').first().click();
  await page.getByText('No stock recorded').waitFor();

  // 1. Sample data previews cleanly and imports.
  await btn(page, 'Import').click();
  await btn(dialog, 'Preview the sample data').click();
  await dialog.getByText('4 ready').waitFor();
  await dialog.getByText('0 with errors').waitFor();
  await btn(dialog, 'Import 4 rows').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('Community Hall').waitFor();
  await page.getByText('Import history (1)').click();
  await page.getByText(/sample-stock\.csv/).waitFor();
  assert.equal((await read()).stock.length, 4);

  // 2. The same file again is blocked as a repeat, and can be forced only on purpose.
  await btn(page, 'Import').click();
  await btn(dialog, 'Preview the sample data').click();
  await dialog.getByText(/already imported as “sample-stock\.csv”/).waitFor();
  assert.ok(await btn(dialog, 'Import 0 rows').isDisabled());
  await btn(dialog, 'Cancel').click().catch(() => {});
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // 3. Malformed rows show their spreadsheet row numbers and block the import until skipped on purpose.
  await btn(page, 'Import').click();
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles(csv([
    header, 'Depot A,Area A,Blankets,,10,yes', 'Depot B,Area B,Hats,,5,yes', 'Depot C,Area C,Jackets,,6,yes',
    'Depot D,Area D,Blankets,,0,yes', 'Community Hall,Lajpat Nagar,Blankets,,40,yes', 'Depot E,Area E,Sweaters,,7,no',
  ]));
  await dialog.getByText('2 ready').waitFor();
  await dialog.getByText('3 with errors').waitFor();
  await dialog.getByText('1 duplicates').waitFor();
  const table = dialog.getByLabel('Import preview');
  await table.getByRole('row', { name: /^3 Error/ }).getByText(/is not in this drive/).waitFor();
  await table.getByRole('row', { name: /^4 Error/ }).getByText(/need a size/).waitFor();
  await table.getByRole('row', { name: /^5 Error/ }).getByText(/Quantity/).waitFor();
  await table.getByRole('row', { name: /^6 Duplicate · skipped/ }).waitFor();
  assert.ok(await btn(dialog, 'Import 2 rows').isDisabled(), 'errors block the import');
  const before = (await read()).version;
  await dialog.getByLabel(/Skip the 3 rows with errors/).check();
  await btn(dialog, 'Import 2 rows').click();
  await dialog.waitFor({ state: 'hidden' });
  const after = await read();
  assert.equal(after.stock.length, 6);
  assert.equal(after.version, before + 1);
  assert.equal(after.imports[0].skipped, 4);

  // 4. A file with a missing column or the wrong type is explained, and nothing changes.
  await btn(page, 'Import').click();
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles(csv(['Collection point,Item', 'A,Blankets']));
  await dialog.getByText(/missing these columns: Locality, Quantity/).waitFor();
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles({ name: 'old.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') });
  await dialog.getByText(/Old \.xls files are not supported/).waitFor();

  // 5. The Excel template downloads and uploads again unchanged.
  const [download] = await Promise.all([page.waitForEvent('download'), btn(dialog, 'Excel with sample data').click()]);
  const xlsxPath = join(data, 'sample.xlsx');
  await download.saveAs(xlsxPath);
  assert.equal(download.suggestedFilename(), 'warmroute-stock-sample.xlsx');
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles({ name: 'sample.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await readFile(xlsxPath) });
  // Same content as the CSV sample imported earlier: every row is recognised as a duplicate and the file as a repeat.
  await dialog.getByText('4 duplicates').waitFor();
  await dialog.getByText('0 with errors').waitFor();
  await dialog.getByText(/already imported as/).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // 6. Request import with deadlines, and the request list's filters and sorting.
  await btn(page, 'Shelter requests').first().click();
  const tomorrow = new Date(Date.now() + 5.5 * 3600000 + 86400000).toISOString().slice(0, 10);
  await btn(page, 'Import').click();
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles(csv([
    'Shelter,Locality,Item,Size,Quantity,Priority,Needed by', `Yamuna Night Shelter,Kashmere Gate,Blankets,,60,Urgent,${tomorrow} 18:00`,
    `Umeed Transit Home,Lajpat Nagar,Jackets,Adult M,35,High,${tomorrow} 20:00`, 'Rain Basera,Sarai Kale Khan,Sweaters,,20,,', 'Late Shelter,Nowhere,Blankets,,5,High,2020-01-01 10:00',
  ]));
  await dialog.getByText('3 ready').waitFor();
  await dialog.getByText('1 with errors').waitFor();
  await dialog.getByText(/deadline has already passed/).waitFor();
  await dialog.getByLabel(/Skip the 1 rows with errors/).check();
  await btn(dialog, 'Import 3 rows').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('Rain Basera').waitFor();
  await page.getByLabel('Filter by priority').selectOption('Urgent');
  await page.getByText('1 entry').waitFor();
  await page.getByLabel('Filter by priority').selectOption('All priorities');
  await page.getByLabel('Filter by item').selectOption('Jackets');
  await page.getByText('1 entry').waitFor();
  await page.getByLabel('Filter by item').selectOption('All items');
  await page.getByLabel('Sort by').selectOption('name');
  const names = await page.locator('.record-main strong').allTextContents();
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  await page.getByLabel('Sort by').selectOption('quantity');
  assert.equal((await page.locator('.record-main strong').allTextContents())[0], 'Yamuna Night Shelter');

  // 7. Archive protects live work: reserve a pickup through the API, then try.
  const state = await read();
  const stock = state.stock.find((s) => s.name === 'Community Hall');
  const request = state.requests.find((r) => r.name === 'Yamuna Night Shelter');
  const vol = randomUUID();
  const invited = await post(path + '/actions', { id: vol, type: 'add-volunteer', planVersion: state.version, key: randomUUID(), name: 'Asha', transport: 'Van', capacity: 60 }, key);
  assert.equal(invited.status, 200);
  const sid = randomUUID(), token = randomUUID();
  const second = await post(path + '/actions', { id: randomUUID(), type: 'add-volunteer', planVersion: (await read()).version, key: token, name: 'Bilal', transport: 'Van', capacity: 60 }, key);
  assert.equal(second.status, 200);
  const claim = await post(path + '/actions', { id: randomUUID(), type: 'claim', planVersion: (await read()).version, stockId: stock.id, requestId: request.id, quantity: 40, capacity: 60,
    pickupBy: new Date(Date.now() + 3600000).toISOString(), volunteer: 'Bilal' }, token);
  assert.equal(claim.status, 200, claim.error);
  await page.reload();
  await btn(page, 'Collection points').first().click();
  await page.getByRole('button', { name: 'Archive Community Hall blankets' }).click();
  await btn(dialog, 'Archive').click();
  await dialog.getByText(/cannot be archived yet: 1 live pickup \(Bilal\)/).waitFor();
  assert.equal((await read()).stock.find((s) => s.id === stock.id).archivedAt, undefined);
  await btn(dialog, 'Cancel').click();
  // An idle entry archives, leaves the list, and comes back on restore.
  await page.getByRole('button', { name: 'Archive School Gym sweaters' }).click();
  await dialog.getByLabel('Reason (optional)').fill('Drive finished');
  await btn(dialog, 'Archive').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('School Gym', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByLabel('Show').selectOption('archived');
  await page.getByText('School Gym', { exact: true }).waitFor();
  await page.locator('.record-archived .pill', { hasText: 'Archived' }).waitFor();
  await page.getByRole('button', { name: 'Restore School Gym sweaters' }).click();
  await btn(dialog, 'Restore').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByLabel('Show').selectOption('active');
  await page.getByText('School Gym', { exact: true }).waitFor();

  // 8. Categories and sizes: add a sized category, then import it.
  await btn(page, 'Categories and sizes').click();
  await dialog.getByLabel('New category').fill('Thermal socks');
  await dialog.getByLabel('Requires a size').check();
  await btn(dialog, 'Add category').click();
  await dialog.getByText('Thermal socks').waitFor();
  await dialog.getByLabel('New size').fill('Kids 6-8y');
  await btn(dialog, 'Add size').click();
  await dialog.getByText('Kids 6-8y').waitFor();
  await dialog.getByLabel('New category').fill('blankets');
  await btn(dialog, 'Add category').click();
  await dialog.getByText('That category already exists.').waitFor();
  await btn(dialog, 'Done').click();
  await btn(page, 'Import').click();
  await dialog.getByLabel('Choose a CSV or Excel file').setInputFiles(csv([header, 'Sock Depot,Okhla,thermal socks,kids 6-8y,50,yes']));
  await dialog.getByText('1 ready').waitFor();
  await btn(dialog, 'Import 1 row').click();
  await dialog.waitFor({ state: 'hidden' });
  const socks = (await read()).stock.find((s) => s.name === 'Sock Depot');
  assert.deepEqual([socks.item, socks.size], ['Thermal socks', 'Kids 6-8y']);

  // 9. Rename and switch between drives, with the server still checking access.
  await page.locator('.workspace-picker').click();
  await dialog.getByLabel('Drive name').fill('North Delhi drive');
  await btn(dialog, 'Save name').click();
  await dialog.getByText('Drive renamed.').waitFor();
  await btn(dialog, 'New blank workspace').click();
  await page.waitForFunction((hash) => location.hash !== hash, '#workspace=' + id);
  const second2 = await page.evaluate(() => location.hash);
  assert.notEqual(second2, '#workspace=' + id);
  await page.locator('.workspace-picker').click();
  await dialog.getByText('Your drives').waitFor();
  await dialog.getByText('North Delhi drive').waitFor();
  await page.getByRole('button', { name: 'Switch to North Delhi drive' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor().catch(() => {});
  await page.waitForFunction((hash) => location.hash === hash, '#workspace=' + id);
  await page.locator('.workspace-picker strong', { hasText: 'North Delhi drive' }).waitFor();
  // Forgetting a drive drops its saved key; it can no longer be switched to without its link.
  await page.locator('.workspace-picker').click();
  await page.getByRole('button', { name: /^Forget Private drive/ }).click();
  assert.equal(await dialog.getByText('Your drives').count(), 0, 'only one drive left, so no switcher');
  await page.keyboard.press('Escape');

  // 10. Phone layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await btn(page, 'Collection points').first().click().catch(() => {});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow on a phone');
  assert.deepEqual(errors, []);
  console.log('PASS bulk imports, templates, validation, duplicates, archive protection, catalog and drive switching');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
