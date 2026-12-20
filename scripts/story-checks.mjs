// npm run check:story: the 20-blanket story on the built app and an isolated database, at 1280 and 390 px.
// After every step: the total reads 20 of 20, 20 blankets are drawn, the text agrees with the server, and the console
// is clean. Then: a reload in the middle of step 3, a second browser within 3 s, keyboard only, reduced motion,
// axe-core on Tonight, Passbook and both cards, no sideways scroll at 360 px and at 200 % zoom, 25 taps for 20
// blankets, and a drive of one's own from claim to tally in two windows.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { storyStep } from '../src/story.mjs';
import { expectedFacts, next, openStory, ownDrive, playStory, readDrive, readPassbook, rowTiles, stepOf, storyText, tilesOf, totalOf, visit, waitStep } from './story-scenario.mjs';

const flag = process.argv.indexOf('--url');
const target = flag < 0 ? null : new URL(process.argv[flag + 1]);
if (target && (target.pathname !== '/' || target.hash || target.search || target.username || target.password ||
    !(target.protocol === 'https:' || (target.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(target.hostname))))) {
  throw new Error('Use an HTTPS site root or a loopback server.');
}
if (!target && !existsSync('dist/index.html')) throw new Error('Build the app first: npm run build');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const data = target ? null : await mkdtemp(join(tmpdir(), 'warmroute-story-'));
const server = target ? null : spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_STORAGE: 'file', WARMROUTE_DATA_DIR: data, WARMROUTE_SWEEP_MS: '0', PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];
let site;

// A page that records console errors and failed responses. A refused claim in the race (step 1) is expected.
async function open(width, height = 860, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...options });
  await context.addInitScript({ path: axePath });
  await context.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.allowConflicts = false;
  page.on('pageerror', (error) => problems.push(`${width}px page error: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() < 400) return;
    if (response.status() === 409 && page.allowConflicts && /\/actions$/.test(response.url())) return;
    problems.push(`${width}px ${response.status()} ${response.request().method()} ${response.url()}`);
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/status of 409/.test(message.text()) && page.allowConflicts) return;
    if (/Failed to load resource/.test(message.text())) return; // reported with its address by the response listener
    problems.push(`${width}px console: ${message.text()}`);
  });
  return page;
}

async function axe(page, where) {
  // Judge the settled page: a stamp or a blanket in mid-flight is faded on purpose for a fraction of a second.
  await page.waitForFunction(() => document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .every((a) => a.playState !== 'running'), null, { timeout: 5000 });
  const found = await page.evaluate(async () => (await window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    rules: { region: { enabled: false } },
  })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  assert.deepEqual(found, [], `axe on ${where}`);
}

async function fits(page, where) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
    ? [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map((e) => e.className || e.tagName)
    : null);
  assert.equal(wide, null, `sideways scroll on ${where}: ${wide}`);
}

// After every step, the page and the server must agree.
async function checkStep(page, id, label) {
  const drive = await readDrive(site, id);
  const { step, facts } = expectedFacts(drive);
  assert.equal(await stepOf(page), step, `${label}: the bar shows the server's step`);
  assert.equal(await totalOf(page), '20 of 20', `${label}: total`);
  assert.equal(await tilesOf(page), 20, `${label}: 20 blankets drawn`);
  for (const row of await rowTiles(page)) assert.equal(row.inside, row.shown, `${label}: ${row.who} says ${row.shown}, ${row.inside} blankets drawn in its row`);
  const text = await storyText(page);
  for (const fact of facts) assert.ok(text.includes(fact), `${label}: "${text}" should mention "${fact}"`);
  const book = await readPassbook(site, id);
  assert.equal(book.tally.ok, true, `${label}: passbook adds up`);
  assert.equal(book.tally.lots.find((lot) => lot.stockId === 'lot-blankets').counted, 20, `${label}: 20 counted`);
  return { drive, step };
}

try {
  if (target) site = target.origin;
  else {
    const [line] = await once(server.stdout, 'data');
    site = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }

  // 1. The story at two widths, checked after every step.
  for (const width of [1280, 390]) {
    const page = await open(width);
    const id = await openStory(page, site);
    const first = await readDrive(site, id);
    // The expected first plan: 20 blankets to Seva, 6 jackets to Asha.
    assert.deepEqual(first.matches.map((m) => [m.stockId, m.requestId, m.quantity]).sort(),
      [['lot-blankets', 'need-seva', 20], ['lot-jackets', 'need-asha-jackets', 6]]);
    await checkStep(page, id, `${width}px start`);
    // A ready load can be sent to a WhatsApp group: what, where from, and the drive's clean link.
    const share = decodeURIComponent((await page.locator('.ready a[href^="https://wa.me/?text="]').first().getAttribute('href')).slice('https://wa.me/?text='.length));
    const prefix = share.match(/^20 blankets for Seva Community Home, Saket, needed by .+?\. Pick up at Hostel Gate, Lajpat Nagar\. First to tap gets them: /)?.[0];
    assert.ok(prefix, 'ready load has the correct WhatsApp text');
    assert.equal(share.slice(prefix.length), `${site}/#workspace=${id}`);
    assert.doesNotMatch(share, /key=/);
    let presses = 0;
    await axe(page, `Tonight ${width}px`);
    page.allowConflicts = true;
    await playStory(page, { after: async (step) => {
      presses++;
      page.allowConflicts = false;
      await checkStep(page, id, `${width}px step ${step}`);
    } });
    assert.ok(presses <= 7, `story finished in ${presses} presses`);
    assert.match(await page.getByTestId('stamp').textContent(), /Tallied, 20 of 20/);
    const end = await readDrive(site, id);
    assert.deepEqual(end.requests.filter((r) => r.item === 'Blankets').map((r) => [r.id, r.delivered]).sort(), [['need-asha', 7], ['need-seva', 12]]);
    await axe(page, `Tonight at the end ${width}px`);
    await fits(page, `Tonight ${width}px`);
    await page.getByRole('button', { name: 'Passbook', exact: true }).first().click();
    await page.getByText(/The passbook adds up/).waitFor();
    await axe(page, `Passbook ${width}px`);
    await fits(page, `Passbook ${width}px`);
    const run = end.pickups.find((p) => p.stockId === 'lot-blankets');
    const root = run.revision?.rootId ?? run.id;
    await visit(page, `${site}/#workspace=${id}&run=${root}`);
    await page.locator('[data-testid=run-card][data-state=missing], [data-testid=run-card][data-state=done]').waitFor();
    await axe(page, `Run card ${width}px`);
    await fits(page, `Run card ${width}px`);
    console.log(`PASS story at ${width}px: ${presses} presses, 20 of 20 after every step, stamp, passbook, run card`);
    await page.context().close();
  }

  // 2. Cards in their working states, axe and 360 px: a run with a change waiting, and a shelter with a load arriving.
  {
    const page = await open(360, 740);
    const id = await openStory(page, site);
    page.allowConflicts = true;
    for (let step = 1; step < 4; step++) await next(page);
    page.allowConflicts = false;
    const drive = await readDrive(site, id);
    const run = drive.pickups.find((p) => p.proposal);
    // The phone's own speech, replaced by a recorder with one Hindi voice; the driver had turned reading on.
    await page.context().addInitScript(() => {
      if (location.protocol === 'about:') return;
      window.spoken = JSON.parse(sessionStorage.getItem('test-spoken') ?? '[]');
      const voices = [{ lang: 'hi-IN', name: 'Test Hindi' }];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => voices, cancel() {}, addEventListener() {}, removeEventListener() {},
        speak: (utterance) => { window.spoken.push(utterance.text); sessionStorage.setItem('test-spoken', JSON.stringify(window.spoken)); } } });
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      localStorage.setItem('warmroute-voice', 'on');
    });
    await visit(page, `${site}/#workspace=${id}&run=${run.id}`);
    await page.locator('[data-testid=run-card][data-state=change]').waitFor();
    await page.waitForFunction(() => window.spoken.length > 0);
    assert.deepEqual(await page.evaluate(() => window.spoken), ['प्लान बदला है। Seva Community Home को अब 12 कंबल चाहिए। बाकी 8 Asha Night Shelter ले जाइए। गाड़ी रोककर जवाब दीजिए।']);
    assert.equal(await page.getByRole('button', { name: 'Read changes aloud' }).getAttribute('aria-pressed'), 'true');
    await page.reload();
    await page.locator('[data-testid=run-card][data-state=change]').waitFor();
    await page.waitForTimeout(500);
    assert.equal((await page.evaluate(() => window.spoken)).length, 1, 'a change is read once, not again after a reload');
    await axe(page, 'Run card, change waiting, 360px');
    const runShare = decodeURIComponent(await page.locator('.run-share').getAttribute('href'));
    assert.match(runShare, new RegExp(`Your run: 20 blankets from Hostel Gate to Seva Community Home\\. Open it here: .*#workspace=${id}&run=${run.id}$`), runShare);
    await fits(page, 'Run card, change waiting, 360px');
    await page.getByTestId('run-main').click();
    await page.locator('[data-testid=run-card][data-state=road]').waitFor();
    assert.equal(await page.locator('.run-share').count(), 0, 'a split cannot be shared as one destination');
    await visit(page, `${site}/#workspace=${id}&receive=need-asha`);
    await page.getByTestId('receive-count').fill('7');
    await page.getByLabel('What is wrong with the rest?').waitFor();
    await axe(page, 'Receive card, short count, 360px');
    await fits(page, 'Receive card, 360px');
    for (const place of ['Tonight', 'Passbook', 'Stock']) {
      await page.getByRole('button', { name: place, exact: true }).first().click();
      await page.waitForTimeout(300);
      await fits(page, `${place} at 360px`);
    }
    await page.context().close();
    // 200 % zoom on a 1280 px laptop is a 640 px wide page.
    const zoomed = await open(640, 400);
    await visit(zoomed, `${site}/#workspace=${id}`);
    await zoomed.getByTestId('statement').waitFor();
    await fits(zoomed, 'Tonight at 200 % zoom');
    await zoomed.context().close();
    // A tablet: the places, the language menu and the buttons must share the top without pushing the page sideways.
    for (const width of [820, 1024]) {
      const tablet = await open(width, 900);
      await visit(tablet, `${site}/#workspace=${id}`);
      await tablet.getByTestId('statement').waitFor();
      for (const place of ['Tonight', 'Runs', 'Passbook', 'Stock']) {
        await tablet.getByRole('button', { name: place, exact: true }).first().click();
        await tablet.waitForTimeout(300);
        await fits(tablet, `${place} at ${width}px`);
      }
      await tablet.context().close();
    }
    console.log('PASS run card (change, road) and receive card: axe and 360 px; 200 % zoom; places at 820 and 1024 px');
  }

  // 3. Reload in the middle of step 3, then carry on; a second browser sees each change within 3 s.
  {
    const page = await open(1280);
    const id = await openStory(page, site);
    const watcher = await open(1280);
    await visit(watcher, `${site}/#workspace=${id}`);
    await watcher.getByTestId('statement').waitFor();
    page.allowConflicts = true;
    await next(page);
    page.allowConflicts = false;
    await next(page);
    assert.equal(await stepOf(page), 3);
    await page.getByTestId('story-next').click();
    await page.reload();
    await page.getByTestId('statement').waitFor();
    let step = await stepOf(page);
    assert.ok([3, 4].includes(step), `after the reload the story is at step ${step}`);
    if (step === 3) step = await next(page);
    assert.equal(step, 4);
    const drive = await readDrive(site, id);
    assert.equal(drive.pickups.filter((p) => p.proposal).length, 1, 'one change waiting, never two');
    assert.equal(drive.requests.find((r) => r.id === 'need-seva').quantity, 12);
    await checkStep(page, id, 'after the reload');
    const atStep = (s) => watcher.waitForFunction((want) => document.querySelector('section.story')?.dataset.step === String(want), s, { timeout: 3000 });
    await atStep(await stepOf(page));
    for (let i = 0; i < 3; i++) {
      const from = Date.now();
      const now = await next(page);
      await atStep(now);
      const lag = Date.now() - from;
      assert.equal(await stepOf(watcher), now);
      console.log(`  second browser saw step ${now} after ${lag} ms`);
    }
    await page.getByTestId('stamp').waitFor();
    await page.context().close();
    await watcher.context().close();
    console.log('PASS reload in step 3 continues without doubling the change; a second browser follows within 3 s');
  }

  // 4. Keyboard only, with reduced motion: the whole story from the keyboard, focus always visible, nothing animates.
  {
    const page = await open(1280, 860, { reducedMotion: 'reduce' });
    const id = await openStory(page, site);
    page.allowConflicts = true;
    await playStory(page, { keyboard: true, after: async (step) => {
      page.allowConflicts = false;
      if (step < 7) {
        // The button rests for a moment after each step (a double tap must not answer the next one).
        await page.waitForSelector('[data-testid="story-next"]:not([disabled])');
        const ring = await page.evaluate(() => {
          const button = document.querySelector('[data-testid="story-next"]');
          button.focus();
          const style = getComputedStyle(button);
          return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none';
        });
        assert.ok(ring, `focus ring visible at step ${step}`);
      }
    } });
    assert.equal(storyStep(await readDrive(site, id)), 7);
    const motion = await page.evaluate(() => [...document.querySelectorAll('.tile, .stamp')].map((e) => getComputedStyle(e).animationName).filter((name) => name !== 'none'));
    assert.deepEqual(motion, [], 'reduced motion: no animation');
    await page.context().close();
    console.log('PASS keyboard only, focus visible, reduced motion');
  }

  // 5. 25 taps for 20 blankets, from the panel a visitor opens at the end of the story.
  {
    const page = await open(1280);
    await openStory(page, site);
    page.allowConflicts = true;
    await playStory(page);
    await page.getByTestId('story-dare').click();
    await page.getByTestId('storm-open').click();
    await page.getByTestId('storm-go').click();
    const result = page.getByTestId('storm-result');
    await result.waitFor({ timeout: 30000 });
    const text = await result.textContent();
    assert.match(text, /25 taps for 20 blankets, sent at the same moment\. 20 got one\. 5 were told none were left\./, text);
    assert.match(text, /20 of 20 accounted for, each promised to a different volunteer \(20\)/, text);
    await axe(page, 'the dare panel with the result');
    const link = result.getByRole('link', { name: 'Open that drive' });
    assert.equal(await link.getAttribute('target'), null);
    const destination = await link.getAttribute('href');
    await link.click();
    await page.waitForURL(site + destination);
    await page.getByTestId('statement').waitFor();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal(page.context().pages().length, 1);
    assert.equal((await readDrive(site, destination.split('=')[1])).pickups.length, 20);
    await page.context().close();
    console.log('PASS 25 taps for 20 blankets: 20 yes, 5 no, 20 of 20 in the passbook');
  }

  // 6. A drive of one's own, from stock typed by hand to a tally, in two windows.
  {
    const laptop = await open(1280);
    const phone = await open(390, 800, { isMobile: true, hasTouch: true });
    await openStory(laptop, site);
    laptop.allowConflicts = true;
    await playStory(laptop);
    laptop.allowConflicts = false;
    const id = await ownDrive({ laptop, phone, site });
    assert.equal(await totalOf(laptop), '15 of 15');
    const drive = await readDrive(site, id);
    assert.equal(drive.variant, 'own');
    assert.deepEqual(drive.requests.map((r) => [r.name, r.delivered]).sort(), [['Night shelter A', 10], ['Night shelter B', 5]]);
    const book = await readPassbook(site, id);
    assert.equal(book.tally.ok, true);
    assert.match(await laptop.getByTestId('stamp').textContent(), /Tallied, 15 of 15/);
    await axe(laptop, 'own drive Tonight');
    await laptop.context().close();
    await phone.context().close();
    console.log('PASS own drive: stock and needs by hand, claim, pickup, change, two receipts, tally 15 of 15');
  }

  assert.deepEqual(problems, [], 'console errors and failed requests');
  console.log('PASS check:story');
} finally {
  await browser.close();
  if (server) {
    server.kill();
    await once(server, 'exit').catch(() => {});
    await rm(data, { recursive: true, force: true });
  }
}
