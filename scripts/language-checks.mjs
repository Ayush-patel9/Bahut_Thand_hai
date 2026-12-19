// Completes a claim and a delivery in English, Hindi and Bengali on an isolated demo drive, checks that the
// choice survives a reload, and that names typed by people are never translated.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { t, setLanguage, LANGUAGES, STORAGE_KEY } from '../src/i18n.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const data = await mkdtemp(join(tmpdir(), 'warmroute-language-'));
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
const errors = [];
try {
  const [line] = await once(server.stdout, 'data');
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({ channel: 'chrome' });
  const pickupBy = () => new Date(Date.now() + 1800000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  for (const { code, name } of LANGUAGES) {
    setLanguage(code, { save: false });
    const created = await (await fetch(origin + '/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'demo' }) })).json();
    const read = async () => (await (await fetch(`${origin}/api/workspaces/${created.id}`)).json()).workspace;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', (error) => errors.push(`${code}: ${error.message}`));
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await page.goto(`${origin}/#workspace=${created.id}`);

    // The switcher is in the header on every page; choosing a language changes the whole screen and is announced.
    await page.getByLabel('Language', { exact: true }).or(page.getByLabel(t('Language'), { exact: true })).first().waitFor();
    await page.locator('.language-switcher select').selectOption(code);
    assert.equal(await page.evaluate(() => document.documentElement.lang), code, 'html lang');
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), code, 'saved choice');
    await page.getByText(t('Delivery plan'), { exact: true }).first().waitFor();
    if (code !== 'en') {
      assert.equal(await page.getByText('Delivery plan', { exact: true }).count(), 0, 'English heading left on a translated page');
      await page.locator('.language-switcher [role=status]').filter({ hasText: t('Language changed to {language}.', { language: name }) }).waitFor();
    }

    // Claim a pickup. The volunteer name is typed text and must stay exactly as typed.
    const volunteer = `Volunteer ${code.toUpperCase()} ${name}`;
    const label = t('Claim {quantity} {item} for {name}', { quantity: 14, item: t('Sweaters').toLowerCase(), name: 'Seva Community Home' });
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByLabel(t('Volunteer name'), { exact: true }).fill(volunteer);
    await page.getByLabel(t('Pick up by')).fill(pickupBy());
    await page.getByRole('button', { name: t('Confirm claim'), exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('status').filter({ hasText: t('Pickup claimed.') }).first().waitFor();
    assert.ok(JSON.stringify(await read()).includes(volunteer), `${code}: claim recorded for the typed name`);

    // Deliver it from the Pickups page.
    await page.getByRole('button', { name: t('Pickups'), exact: true }).first().click();
    await page.locator('li').filter({ hasText: volunteer }).getByRole('button', { name: t('Mark collected'), exact: true }).click();
    await page.getByRole('status').filter({ hasText: t('Pickup marked as collected.') }).first().waitFor();
    const row = page.locator('li').filter({ hasText: volunteer }).filter({ has: page.getByRole('button', { name: t('Record delivery'), exact: true }) }).first();
    await row.getByRole('button', { name: t('Record delivery'), exact: true }).click();
    await page.locator('dialog input[type=number]').fill('14');
    await page.getByLabel(t('I checked the handoff location and counted the usable items.')).check();
    await page.getByRole('button', { name: t('Save delivery'), exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('status').filter({ hasText: t('Delivery recorded. The plan is up to date.') }).first().waitFor();
    const after = await read();
    assert.equal(after.requests.find((request) => request.name === 'Seva Community Home' && request.item === 'Sweaters').delivered, 14, `${code}: delivery recorded`);
    assert.ok(JSON.stringify(after).includes(volunteer), `${code}: typed name kept in the record`);

    // Reload: the language, the typed name and the delivery are all still there.
    await page.reload();
    await page.getByText(t('Delivery plan'), { exact: true }).first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.lang), code, 'html lang after reload');
    assert.equal(await page.locator('.language-switcher select').inputValue(), code, 'switcher after reload');
    await page.getByRole('button', { name: t('Activity'), exact: true }).first().click();
    await page.getByText(volunteer).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
    console.log(`PASS ${name}: claim, delivery, reload keeps ${code}, typed name unchanged`);
    await context.close();
  }

  // A browser that prefers Bengali and has no saved choice starts in Bengali; a saved choice wins over it.
  const preferring = await browser.newContext({ locale: 'bn-BD', viewport: { width: 1280, height: 900 } });
  const first = await preferring.newPage();
  await first.goto(origin);
  assert.equal(await first.evaluate(() => document.documentElement.lang), 'bn');
  await first.evaluate((key) => localStorage.setItem(key, 'hi'), STORAGE_KEY);
  await first.reload();
  assert.equal(await first.evaluate(() => document.documentElement.lang), 'hi');
  console.log('PASS browser language is the default and a saved choice wins');
  await preferring.close();
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
  await once(server, 'exit').catch(() => {});
  await rm(data, { recursive: true, force: true });
}
