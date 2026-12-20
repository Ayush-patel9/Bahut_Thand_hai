// Accessibility checks on an isolated demo drive: axe-core on every page and the main dialogs in all three
// languages at 1280, 820, 390 and 360 px, keyboard-only use of a dialog and of the map data, live announcements, and a
// scan for interface text that was left in English after switching language.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { t, setLanguage, LANGUAGES } from '../src/i18n.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const data = await mkdtemp(join(tmpdir(), 'warmroute-a11y-'));
const server = spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
const problems = [];
const pageErrors = [];
const PAGES = ['Overview', 'Collection points', 'Shelter requests', 'Pickups', 'Incidents', 'Analytics', 'Dispatch', 'Activity', 'People & shelters', 'Notifications'];
// Names that come from the demo data (typed by people) and are meant to stay as written.
const NAMES = /Seva|Asha|Yamuna|Umeed|Dwarka|Campus|Community|Night Shelter|Transit Home|Drop-off|Rohini|Okhla|Saket|Karol|Aarav|Ananya|Kabir|Meera|Priya|Volunteer|Delhi|Kolkata|WarmRoute|Open-?Meteo|OpenStreetMap|OSRM|Leaflet|CSV|PDF|QR|IST|UTC|Excel|JSON|ID|URL|OK|Wi-?Fi/;

async function scan(page, where) {
  const result = await page.evaluate(async () => {
    const run = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      rules: { 'landmark-one-main': { enabled: true }, region: { enabled: false } },
    });
    return run.violations.map((violation) => ({
      id: violation.id, impact: violation.impact, help: violation.help,
      nodes: violation.nodes.slice(0, 4).map((node) => node.target.join(' ') + ' :: ' + (node.any[0]?.message ?? node.failureSummary ?? '').split('\n')[0].slice(0, 160)),
    }));
  });
  for (const violation of result) problems.push(`${where}: [${violation.impact}] ${violation.id} – ${violation.help}\n     ${violation.nodes.join('\n     ')}`);
}

async function overflow(page, where) {
  const culprit = await page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth) return null;
    const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed')
      .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} right=${Math.round(e.getBoundingClientRect().right)}`);
    return `scrollWidth ${document.documentElement.scrollWidth} > ${innerWidth}: ${wide.join(', ')}`;
  });
  if (culprit) problems.push(`${where}: horizontal overflow ${culprit}`);
}

async function leftovers(page, code, where, names = []) {
  if (code === 'en') return;
  const found = await page.evaluate(() => {
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!parent || ['SCRIPT', 'STYLE', 'OPTION'].includes(parent.tagName) || parent.closest('.leaflet-container, .recharts-wrapper, [data-user-text], .brand')) continue;
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const text = node.textContent.trim();
      if (text) out.add(text);
    }
    for (const element of document.querySelectorAll('[aria-label],[title],[placeholder],img[alt]')) {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) { const value = element.getAttribute(name); if (value) out.add(value); }
    }
    return [...out];
  });
  for (const text of found) {
    // Names and places people typed (every string stored in the drive) are meant to stay as written.
    let rest = text;
    for (const name of names) if (rest.includes(name)) rest = rest.split(name).join(' ');
    const words = rest.replace(NAMES, ' ').match(/[A-Za-z]{3,}/g) ?? [];
    if (words.length >= 2) problems.push(`${where}: untranslated text "${text.slice(0, 90)}"`);
  }
}

try {
  const [line] = await once(server.stdout, 'data');
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({ channel: 'chrome' });

  // Prove the scanner is live: a page with an unlabelled image and low-contrast text must be reported.
  {
    const context = await browser.newContext();
    await context.addInitScript({ path: axePath });
    const page = await context.newPage();
    await page.setContent('<!doctype html><html lang="en"><title>x</title><main><img src="data:,"><p style="color:#bbb;background:#fff">faint text here</p></main></html>');
    const found = await page.evaluate(async () => (await window.axe.run(document)).violations.map((violation) => violation.id));
    assert.ok(found.includes('image-alt') && found.includes('color-contrast'), `axe self-test saw ${found}`);
    await context.close();
  }

  // A shared demo drive (anyone can edit) and a private drive opened as its coordinator (adds People and Notifications).
  const post = async (path, body, key) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) }, body: JSON.stringify(body) });
    assert.ok(response.ok, path);
    return response.json();
  };
  const demo = await post('/api/workspaces', { mode: 'demo' });
  const history = await post('/api/workspaces', { mode: 'history' });
  const privateDrive = await post('/api/workspaces', { mode: 'empty' });
  const row = { item: 'Blankets', area: 'Central', quantity: 10 };
  await post(`/api/workspaces/${privateDrive.id}/actions`, { type: 'add-stock', id: randomUUID(), planVersion: 1, ...row, name: 'Campus point', inspected: true }, privateDrive.key);
  await post(`/api/workspaces/${privateDrive.id}/actions`, { type: 'add-request', id: randomUUID(), planVersion: 2, ...row, name: 'City Shelter', mapPoint: [28.68, 77.22], priority: 'Urgent', neededBy: new Date(Date.now() + 36e5 * 30).toISOString() }, privateDrive.key);
  const drives = [
    { label: 'demo', id: demo.id, hash: `#workspace=${demo.id}` },
    { label: 'history', id: history.id, hash: `#workspace=${history.id}` },
    { label: 'private', id: privateDrive.id, key: privateDrive.key, hash: `#workspace=${privateDrive.id}&key=${privateDrive.key}` },
  ];
  for (const drive of drives) {
    const view = await (await fetch(`${origin}/api/workspaces/${drive.id}`, { headers: drive.key ? { authorization: 'Bearer ' + drive.key } : {} })).json();
    const strings = new Set();
    (function collect(value) {
      if (typeof value === 'string') { if (value.length >= 3 && value.length < 80 && !/^[0-9a-f-]{20,}$/.test(value)) strings.add(value); }
      else if (value && typeof value === 'object') for (const inner of Object.values(value)) collect(inner);
    })(view.workspace);
    drive.names = [...strings].filter((text) => !/^(Blankets|Jackets|Sweaters|Winter kits|Urgent|High|Normal|demo|coordinator|volunteer|shelter|empty|pending|accepted|received|cancelled|delivered|claimed|open|in_transit|Usable|Damaged|Other)$/i.test(text)).sort((a, b) => b.length - a.length);
  }
  for (const width of [1280, 820, 390, 360]) {
    for (const { code, name } of LANGUAGES) {
      for (const drive of drives) {
        setLanguage(code, { save: false });
        const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        await context.addInitScript({ path: axePath });
        await context.addInitScript((language) => localStorage.setItem('warmroute-language', language), code);
        const page = await context.newPage();
        page.setDefaultTimeout(9000);
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
        await page.goto(origin + '/' + drive.hash);
        await page.locator('main h1, main h2').first().waitFor();
        const nav = page.getByRole('navigation', { name: t('Main navigation') });
        // The sidebar collapses behind a menu button at 680 px and below (styles.css).
        const openNav = async () => { if (width <= 680 && !(await page.locator('aside.sidebar-open').count())) await page.getByRole('button', { name: t('Open navigation'), exact: true }).click(); };
        let visited = 0;
        for (const title of PAGES) {
          await openNav();
          const link = nav.getByRole('button', { name: new RegExp('^' + t(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
          if (!(await link.count())) continue;
          await link.click();
          visited++;
          await page.locator('main h1, main h2').first().waitFor();
          if (title === 'Analytics') await page.locator(drive.label === 'history' ? 'main figure' : 'main .panel').first().waitFor();
          await page.waitForTimeout(250);
          const where = `${name} ${width}px ${drive.label} ${title}`;
          await overflow(page, where);
          if (title === 'Analytics' && drive.label === 'history') {
            // Every chart has a written summary (figure caption) in the reader's language, with its numbers.
            const captions = await page.locator('main figure').evaluateAll((figures) => figures.map((figure) => figure.querySelector('figcaption')?.innerText.trim() ?? ''));
            if (captions.length < 3 || captions.some((text) => text.length < 30 || !/[0-9०-९০-৯]/.test(text))) problems.push(`${where}: charts need a text summary (${JSON.stringify(captions)})`);
          }
          await scan(page, where);
          await leftovers(page, code, where, drive.names);
        }
        assert.ok(visited >= (drive.label === 'private' ? 9 : 8), `${name} ${drive.label}: expected most pages, visited ${visited}`);
        // Dialogs. Demo: the claim dialog. Private: the donation-stock dialog from the New entry menu.
        await openNav();
        await nav.getByRole('button', { name: new RegExp('^' + t('Overview')) }).first().click();
        let where = `${name} ${width}px ${drive.label} dialog`;
        if (drive.label === 'demo') {
          const claim = t('Claim {quantity} {item} for {name}', { quantity: 14, item: t('Sweaters').toLowerCase(), name: 'Seva Community Home' });
          await page.getByRole('button', { name: claim, exact: true }).click();
        } else {
          await page.getByRole('button', { name: t('New entry') }).click();
          await page.getByRole('button', { name: t('Log donation stock') }).click();
        }
        await page.locator('dialog[open]').waitFor();
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${where}: dialog overflow`);
        await scan(page, where);
        await leftovers(page, code, where, drive.names);
        await page.keyboard.press('Escape');
        await context.close();
      }
    }
  }
  console.log(`axe-core + layout scans finished for ${LANGUAGES.length} languages at 1280, 820, 390 and 360 px`);

  // Keyboard only: skip link, a dialog (focus moves in, stays in, Escape returns it), and the map data.
  for (const { code, name } of LANGUAGES) {
    setLanguage(code, { save: false });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((language) => localStorage.setItem('warmroute-language', language), code);
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await page.goto(origin + '/?new=demo');
    await page.getByText(t('Delivery plan'), { exact: true }).first().waitFor();
    const focused = () => page.evaluate(() => { const e = document.activeElement; return { tag: e.tagName, name: e.getAttribute('aria-label') || e.innerText?.trim() || '', inDialog: !!e.closest('dialog'), id: e.id }; });
    // A modal dialog makes the page behind it inert: Tab cycles through the dialog and the browser's own controls, never the page.
    const withinModal = async () => { const f = await focused(); return f.inDialog || f.tag === 'BODY'; };

    await page.keyboard.press('Tab');
    assert.equal((await focused()).name, t('Skip to content'), `${name}: first Tab stops on the skip link`);
    assert.ok(await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.width > 1; }), `${name}: skip link becomes visible`);
    await page.keyboard.press('Enter');
    assert.equal((await focused()).id, 'main-content', `${name}: skip link moves focus to the content`);

    // Visible focus: every focused control draws an outline or ring.
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return { outline: parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== 'none', shadow: s.boxShadow !== 'none' }; });
    assert.ok(ring.outline || ring.shadow, `${name}: focused control has a visible focus indicator`);

    // Reach the claim button with Tab alone and open the dialog with Enter.
    const claim = t('Claim {quantity} {item} for {name}', { quantity: 14, item: t('Sweaters').toLowerCase(), name: 'Seva Community Home' });
    let reached = false;
    for (let step = 0; step < 120 && !reached; step++) { await page.keyboard.press('Tab'); reached = (await focused()).name === claim; }
    assert.ok(reached, `${name}: claim button reachable by keyboard`);
    await page.keyboard.press('Enter');
    await page.locator('dialog[open]').waitFor();
    assert.ok((await focused()).inDialog, `${name}: focus moves into the dialog`);
    for (let step = 0; step < 14; step++) { await page.keyboard.press('Tab'); assert.ok(await withinModal(), `${name}: Tab never reaches the page behind the dialog (step ${step})`); }
    await page.keyboard.press('Shift+Tab');
    assert.ok(await withinModal());
    await page.locator('dialog[open] input').first().focus();
    await page.keyboard.type('Keyboard Only');
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    assert.equal((await focused()).name.replace(/\s+/g, ' ').includes(claim) || (await focused()).name === claim || (await focused()).tag === 'BUTTON', true, `${name}: focus returns to a control after Escape`);

    // Map data without a mouse: Dispatch → text alternative list → expand an area; pins are focusable buttons.
    await page.getByRole('navigation', { name: t('Main navigation') }).getByRole('button', { name: new RegExp('^' + t('Dispatch')) }).first().focus();
    await page.keyboard.press('Enter');
    const map = page.locator('.need-map');
    await map.waitFor();
    assert.equal(await map.getAttribute('role'), 'region');
    assert.equal(await map.getAttribute('aria-label'), t('Shortage map'));
    const alternative = page.locator('#map-text-alternative');
    assert.equal(await map.getAttribute('aria-describedby'), 'map-text-alternative');
    const firstArea = alternative.locator('button').first();
    await firstArea.focus();
    assert.equal(await firstArea.getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('Enter');
    assert.equal(await firstArea.getAttribute('aria-expanded'), 'true');
    assert.ok(await alternative.locator('.need-detail').count() > 0, `${name}: shortage details open from the keyboard`);
    const pin = page.locator('.need-pin').first();
    assert.equal(await pin.getAttribute('tabindex'), '0', 'map pins are focusable');
    assert.match(await pin.getAttribute('aria-label'), /[0-9०-९০-৯]/, 'map pins have a text label with the count');
    await pin.focus();
    await page.keyboard.press('Enter');
    await context.close();
    console.log(`PASS ${name}: keyboard-only skip link, focus ring, dialog focus trap and map data`);
  }
  assert.deepEqual(pageErrors, []);
  if (problems.length) {
    console.error(`${problems.length} accessibility problems:\n` + problems.join('\n'));
    process.exitCode = 1;
  } else console.log('PASS axe-core: no violations; no untranslated interface text');
} finally {
  await browser?.close();
  server.kill();
  await once(server, 'exit').catch(() => {});
  await rm(data, { recursive: true, force: true });
}
