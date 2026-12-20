// Run after npm start. Pass the stack root instead to check the published story.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setLanguage, t } from '../src/i18n.mjs';
import { next, openStory, readDrive, readPassbook, visit } from './story-scenario.mjs';

const site = new URL(process.argv[2] || 'http://127.0.0.1:8787').origin;
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
async function inspect(page, screen) {
  await page.evaluate(() => document.fonts.ready);
  const issues = await page.evaluate(async () => {
    const violations = (await window.axe.run()).violations
      .filter(v => ['critical','serious'].includes(v.impact))
      .map(v => [v.id, v.nodes.slice(0, 3).map(n => n.target)]);
    if (document.documentElement.scrollWidth > innerWidth) violations.push('horizontal overflow');
    for (const input of document.querySelectorAll('.search input')) {
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = getComputedStyle(input).font;
      if (pen.measureText(input.placeholder).width > input.clientWidth) violations.push('clipped search');
    }
    return violations;
  });
  if (process.env.SCREEN_DIR) await page.screenshot({ path: process.env.SCREEN_DIR + '/' + screen + '.png' });
  if (issues.length) errors.push([screen, issues]);
}

try {
  for (const [width, height] of [[390,844],[820,1180],[1280,800]]) {
    for (const lang of ['en','hi','bn']) {
      setLanguage(lang, { save: false });
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
      const label = lang + '-' + width;
      page.setDefaultTimeout(15000);
      page.on('pageerror', e => errors.push([label, e.message]));
      await page.addInitScript({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') });
      await page.addInitScript(language => localStorage.setItem('warmroute-language', language), lang);
      const id = await openStory(page, site);
      const button = text => page.getByRole('button', { name: t(text), exact: true }).first();
      await inspect(page, label + '-start');
      await button('Runs').click();
      await page.getByRole('heading', { name: t('Runs'), exact: true }).waitFor();
      await inspect(page, label + '-runs');
      await button('See tonight').click();
      await page.getByTestId('story-next').waitFor();
      for (let i = 1; i <= 6; i++) {
        assert.equal(await next(page), i + 1);
        if (i === 6) await page.getByTestId('stamp').waitFor();
        await inspect(page, label + '-' + i);
      }
      assert.equal((await readPassbook(site, id)).tally.ok, true);
      await page.getByTestId('story-dare').click();
      await page.getByTestId('storm-open').click();
      assert.doesNotMatch(await page.locator('dialog').innerText(), /API|sent by this browser/);
      await inspect(page, label + '-dare');
      await page.keyboard.press('Escape');
      for (const place of ['Passbook','Stock','Runs']) {
        await button(place).click();
        await page.waitForTimeout(350);
        await inspect(page, label + '-' + place + '-end');
      }
      await page.context().close();
      console.log('Checked', label);
    }
  }

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') });
  const initial = await openStory(page, site);
  await page.getByTestId('tally').click();
  await page.getByTestId('stamp').waitFor();
  await page.getByRole('button', { name:'Share', exact:true }).first().click();
  await page.getByRole('button', { name:'The 20-blanket story', exact:true }).click();
  await page.waitForFunction(old => location.hash.includes('workspace=') && !location.hash.includes(old), initial);
  const id = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('workspace');
  await page.getByTestId('statement').waitFor();
  assert.equal(await page.getByTestId('stamp').count(), 0, 'the old drive cannot stamp the new one');
  for (let i = 0; i < 3; i++) await next(page);
  const run = (await readDrive(site, id)).pickups.find(p => p.proposal);
  const card = site + '/#workspace=' + id + '&run=' + run.id;
  await visit(page, card);
  await page.getByTestId('run-second').click();
  await page.getByText(/Bring the other 8 back to Hostel Gate/).waitFor();
  assert.match(await page.locator('#run-title').innerText(), /Take 12 to Seva/);
  await inspect(page, 'withdrawn');
  await visit(page, site + '/#workspace=' + id + '&receive=need-seva');
  assert.equal(await page.getByTestId('receive-count').inputValue(), '12');
  await page.getByTestId('receive-count').fill('13');
  assert.ok(await page.getByTestId('receive-confirm').isDisabled());
  await page.getByTestId('receive-count').fill('12');
  await page.getByTestId('receive-confirm').click();
  await page.getByText('Confirmed here').waitFor();
  await visit(page, card);
  await page.getByText(/Bring the remaining items back/).waitFor();
  assert.equal((await readPassbook(site, id)).tally.ok, true);
  const second = await openStory(page, site);
  // A bad device clock must not put the first pickup in the past.
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() - 3600000; });
  await next(page);
  const winner = (await readDrive(site, second)).pickups.find(p => p.stockId === 'lot-blankets');
  await page.getByRole('button', { name:'Runs', exact:true }).first().click();
  await page.locator('.pickup-row').filter({hasText:'Seva Community Home'}).getByRole('button', {name:'Open run'}).click();
  assert.ok(page.url().endsWith('&run=' + winner.id));
  const count = page.getByTestId('pickup-count');
  assert.equal(await count.inputValue(), '20');
  await count.fill('21');
  assert.ok(await page.getByTestId('run-main').isDisabled());
  await count.fill('18');
  await inspect(page, 'pickup-count');
  await page.getByTestId('run-main').click();
  await page.locator('[data-state=road]').waitFor();
  await page.getByRole('button', { name: 'Stock', exact: true }).first().click();
  await page.getByText('2 not found at pickup').waitFor();
  await page.getByRole('button', { name: /Edit blankets for Hostel Gate/ }).click();
  await page.getByLabel(/Found since pickup/).fill('2');
  await page.locator('dialog').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const lot = (await readDrive(site, second)).stock.find(l => l.id === 'lot-blankets');
  assert.equal(lot.available, 2);
  assert.equal((await readPassbook(site, second)).tally.ok, true);
  assert.deepEqual(errors, []);
  console.log('PASS story, navigation, dare, return instructions, layout and axe in three languages at three widths');
} finally { await browser.close(); }
