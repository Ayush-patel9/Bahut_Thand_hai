// Isolated browser check for analytics: the sample drive, figures against the API, exports, filters, forecast
// scenarios with mocked weather, keyboard use, a 360-pixel layout, offline fallback and role scoping.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-analytics-'));
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0', WARMROUTE_SWEEP_MS: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const shot = async (page, name) => process.env.WARMROUTE_SHOTS && page.screenshot({ path: join(process.env.WARMROUTE_SHOTS, `analytics-${name}.png`), fullPage: true });
try {
  const [line] = await once(server.stdout, 'data');
  const url = 'http://localhost:' + String(line).match(/127\.0\.0\.1:(\d+)/)[1];
  const post = async (path, body, key) => {
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) }, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  const report = async (id, filters = {}, key) => (await post(`/api/workspaces/${id}/analytics`, filters, key)).analytics;
  const csvRows = (text) => text.replace(/^\uFEFF/, '').split('\r\n').map((row) => [...row.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replaceAll('""', '"')));
  const open = async (context, id, width = 1280) => {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: 900 });
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url + '/#workspace=' + id);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    return page;
  };
  const goAnalytics = async (page) => {
    if (await page.getByRole('button', { name: 'Open navigation' }).isVisible()) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Analytics', exact: true }).click();
    await page.getByRole('heading', { name: 'Analytics', level: 1 }).waitFor();
    await page.locator('.analytics:not(.analytics-loading)').waitFor();
  };
  const tile = (page, label) => page.locator('.analytics-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
  const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow: ' + name);

  // 1. Sample history: synthetic label, tiles and table equal the API report.
  const sample = await post('/api/workspaces', { mode: 'history' });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await open(context, sample.id);
  await goAnalytics(page);
  await page.getByText('Synthetic sample history.').waitFor();
  const expected = await report(sample.id);
  const delivered = expected.metrics.find((m) => m.id === 'delivered').value;
  assert.equal(await tile(page, 'Items delivered').innerText(), new Intl.NumberFormat('en-IN').format(delivered));
  assert.equal(await tile(page, 'On-time delivery').innerText(), `${expected.metrics.find((m) => m.id === 'onTime').value}%`);
  assert.ok(await page.locator('.recharts-bar-rectangle').count() > 10, 'daily bars render');
  await page.getByText(/Observed window: .* \(IST, 14 days\)/).waitFor();
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await page.getByText('Projection, not an observed result').waitFor();
  await shot(page, 'sample-desktop');

  // Keyboard: open the calculation and the daily table without a pointer.
  await page.locator('.analytics-metric summary').first().focus();
  await page.keyboard.press('Enter');
  await page.getByText(/Items shelters accepted on deliveries recorded in the range/).waitFor();
  const toggle = page.getByRole('button', { name: 'Show table' }).first();
  await toggle.focus();
  await page.keyboard.press('Enter');
  const totalRow = page.getByRole('region', { name: 'Items per day' }).locator('tfoot tr');
  const totals = (await totalRow.locator('th, td').allInnerTexts()).map((value) => value.trim());
  assert.deepEqual(totals.slice(0, 3), ['Total', String(expected.totals.donated), String(expected.totals.delivered)]);
  assert.equal(await page.getByRole('button', { name: 'Show chart' }).first().getAttribute('aria-expanded'), 'true');

  // Exports: the CSV total row and the PDF match the screen.
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  assert.match(csvDownload.suggestedFilename(), /^warmroute-analytics-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = csvRows(await readFile(await csvDownload.path(), 'utf8'));
  assert.deepEqual(rows.find((row) => row[0] === 'Total').slice(0, 3), ['Total', String(expected.totals.donated), String(expected.totals.delivered)]);
  assert.ok(rows.some((row) => /not field impact/.test(row[1] ?? '')));
  const [pdfDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export PDF' }).click()]);
  const pdf = (await readFile(await pdfDownload.path())).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.includes(`(${delivered} items) Tj`) && pdf.includes('(ESTIMATES) Tj'));

  // Filters narrow every figure to the API's answer for the same filters.
  await page.getByLabel('Filter by item').selectOption('Blankets');
  const blankets = await report(sample.id, { item: 'Blankets' });
  await tile(page, 'Items delivered').filter({ hasText: new Intl.NumberFormat('en-IN').format(blankets.totals.delivered) }).waitFor();
  await page.getByRole('button', { name: '30 days' }).click();
  await page.getByText(/\(IST, 30 days\)/).waitFor();
  await page.getByRole('button', { name: 'Reset' }).click();
  await page.getByText(/\(IST, 14 days\)/).waitFor();

  // Forecast scenarios, then forecast weather from a mocked Open-Meteo response, then a weather outage.
  await page.getByRole('button', { name: 'Cold wave', exact: true }).click();
  await page.locator('.analytics:not(.analytics-loading)').waitFor();
  const forecastTable = page.getByRole('region', { name: 'Seven-day forecast' });
  assert.equal(await forecastTable.getByRole('cell', { name: 'Cold wave', exact: true }).count(), 7);
  const days = Array.from({ length: 8 }, (_, i) => new Date(Date.now() + 330 * 60_000 + i * 86_400_000).toISOString().slice(0, 10));
  await page.route('https://api.open-meteo.com/**', (route) => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ daily: { time: days, temperature_2m_min: [9, 3, 6, 12, 16, 2, 8, 11] } }) }));
  await page.getByRole('button', { name: 'Use forecast weather' }).click();
  await page.getByText(/Night minimums for .* from/).waitFor();
  await forecastTable.getByRole('cell', { name: '3 °C' }).waitFor();
  assert.deepEqual(await forecastTable.locator('tbody tr td:nth-child(2)').allInnerTexts(),
    ['Severe cold wave', 'Cold wave', 'Typical winter', 'Mild nights', 'Severe cold wave', 'Cold wave', 'Typical winter']);
  await shot(page, 'forecast-weather');
  await page.unroute('https://api.open-meteo.com/**');
  await page.route('https://api.open-meteo.com/**', (route) => route.abort());
  await page.getByRole('button', { name: 'Use forecast weather' }).click();
  await page.getByText('The weather forecast is unavailable. Choose a fixed scenario instead.').waitFor();

  // Losing the connection keeps the last report on screen, labelled with its time.
  await page.route('**/analytics', (route) => route.abort());
  await page.getByLabel('Filter by locality').selectOption({ index: 1 });
  await page.getByText(/Showing the report generated/).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Export CSV' }).isDisabled(), 'stale figures cannot be exported for new filters');
  await page.unroute('**/analytics');
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.locator('.analytics-error').waitFor({ state: 'detached' });

  // 360-pixel layout.
  const narrow = await open(context, sample.id, 360);
  await goAnalytics(narrow);
  await fits(narrow, 'analytics at 360px');
  await shot(narrow, 'mobile');
  await narrow.close();

  // 2. A demo drive says it is demo data and opens the sample history straight onto Analytics.
  const demo = await post('/api/workspaces', { mode: 'demo' });
  const demoPage = await open(context, demo.id);
  await goAnalytics(demoPage);
  await demoPage.getByText('Demo data.', { exact: true }).waitFor();
  await demoPage.getByRole('button', { name: 'Open a 4-week sample' }).click();
  await demoPage.getByText('Synthetic sample history.').waitFor();
  await demoPage.getByRole('heading', { name: 'Analytics', level: 1 }).waitFor();

  // 3. A private drive: the coordinator sees an honest empty report; volunteers and shelters see no Analytics at all.
  const { id, key } = await post('/api/workspaces', { mode: 'empty' });
  const coordinator = await browser.newContext();
  await coordinator.addInitScript(([drive, token]) => sessionStorage.setItem('access-' + drive, token), [id, key]);
  const empty = await open(coordinator, id);
  await goAnalytics(empty);
  await empty.getByText('Not enough history for a forecast.').waitFor();
  await empty.getByText('No requests in this window').waitFor();
  assert.equal(await empty.getByText('Synthetic sample history.').count(), 0);
  await empty.route('**/analytics', (route) => route.fulfill({ status: 403, json: { error: 'Access to analytics changed.' } }));
  await empty.getByRole('button', { name: '30 days' }).click();
  await empty.getByText('Access to analytics changed.').waitFor();
  assert.equal(await empty.getByRole('button', { name: 'Export CSV' }).count(), 0, 'a denied report is removed');
  const volunteerKey = randomUUID();
  const invited = await post(`/api/workspaces/${id}/actions`, { id: randomUUID(), type: 'invite', key: volunteerKey, inviteRole: 'volunteer' }, key);
  assert.equal(invited.status, 200);
  const volunteer = await browser.newContext();
  await volunteer.addInitScript(([drive, token]) => sessionStorage.setItem('access-' + drive, token), [id, volunteerKey]);
  const volunteerPage = await open(volunteer, id);
  await volunteerPage.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Overview' }).waitFor();
  assert.equal(await volunteerPage.getByRole('button', { name: 'Analytics', exact: true }).count(), 0);
  assert.equal((await post(`/api/workspaces/${id}/analytics`, {}, volunteerKey)).status, 403);

  assert.deepEqual(errors, []);
  console.log('PASS analytics: sample drive, figures match the API, CSV and PDF exports, filters, scenarios, mocked and failed weather, keyboard, 360px, offline fallback and role scoping');
} finally {
  await browser.close();
  server.kill();
  await rm(data, { recursive: true, force: true });
}
