import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const remoteOrigin = process.argv[2] ? new URL(process.argv[2]) : undefined;
const awsDemo = remoteOrigin?.protocol === 'https:' && /^[a-z0-9]+\.execute-api\.ap-south-1\.amazonaws\.com$/.test(remoteOrigin.hostname);
if (remoteOrigin) {
  assert.equal(remoteOrigin.href, remoteOrigin.origin + '/');
  assert.ok(awsDemo || (remoteOrigin.protocol === 'http:' && remoteOrigin.hostname === '127.0.0.1'),
    'Use an isolated loopback instance or the approved Mumbai demo stack.');
}
const evidence = await mkdtemp(join(tmpdir(), 'warmroute-evidence-'));
const data = await mkdtemp(join(tmpdir(), 'warmroute-browser-'));
const errors = [];

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const browser = await chromium.launch({ channel: 'chrome' });
const server = remoteOrigin ? null : spawn(process.execPath, ['server/http.mjs'], {
  env: { ...process.env, WARMROUTE_TABLE: '', DYNAMODB_ENDPOINT: '', WARMROUTE_DATA_DIR: data, PORT: '0' },
});
try {
  const [line] = server ? await once(server.stdout, 'data') : [];
  const url = remoteOrigin?.origin ?? String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  if (awsDemo) {
    const health = await fetch(url + '/api/health', { redirect: 'error' });
    assert.equal((await health.json()).storage, 'Amazon DynamoDB');
  }
  console.log('Screenshots', evidence);

  const make = async (width) => {
    const p = await browser.newPage({ viewport: { width, height: 860 } });
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
  const btn = (p, name) => p.getByRole('button', { name, exact: true });
  const click = (p, name) => btn(p, name).click();
  const txt = (p, text) => p.getByText(text, { exact: true });
  const field = (p, name) => p.getByLabel(name);
  const shot = async (p, name) => {
    await p.screenshot({ path: join(evidence, name + '.png') });
    assert.ok(
      await p.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog')].every((d) => d.scrollWidth <= d.clientWidth + 1),
      ),
      name,
    );
  };
  const api = (p) => url + '/api/workspaces/' + p.url().split('workspace=')[1];
  const read = async (p) => (await (await fetch(api(p))).json()).workspace;
  const time = () =>
    new Date(Date.now() + 1800000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const row = (p, text) => p.locator('li').filter({ hasText: text }).first();
  async function claim(p, alias) {
    await field(p, 'Volunteer name').fill(alias);
    await field(p, 'Pick up by').fill(time());
    await click(p, 'Confirm claim');
  }
  async function deliver(p, text, n) {
    await click(row(p, text), 'Record delivery');
    await p.locator('dialog input[type=number]').fill(String(n));
    await p.getByLabel(/I checked the handoff/).check();
    await click(p, 'Save delivery');
    await p.locator('dialog').waitFor({ state: 'hidden' });
  }
  {
    const p = await make(1280),
      b = await make(360);
    await p.goto(url + '/?new=demo');
    await txt(p, 'Delivery plan').waitFor();
    await shot(p, 'desktop');
    await b.goto(p.url());
    await txt(b, 'Delivery plan').waitFor();
    await shot(b, 'mobile');
    await click(p.locator('.item-line').filter({ hasText: 'Sweaters' }), 'What if we collect more?');
    await field(p, 'Extra sweaters').fill('12');
    await txt(p, '14 → 21 (+7)').waitFor();
    await shot(p, 'preview');
    await p.keyboard.press('Escape');
    await click(p, 'Refresh workspace');
    assert.equal((await read(p)).version, 1);
    await field(p, 'Filter matches by item').selectOption('Sweaters');
    await Promise.all([p, b].map(async (page, index) => {
      await click(page, 'Claim 14 sweaters for Seva Community Home');
      await field(page, 'Volunteer name').fill(index ? 'Volunteer B' : 'Volunteer A');
      await field(page, 'Pick up by').fill(time());
    }));
    const outcomes = await Promise.all([p, b].map(async page => {
      const response = page.waitForResponse(result => result.url().endsWith('/actions'));
      await click(page, 'Confirm claim');
      return (await response).status();
    }));
    assert.deepEqual(outcomes.slice().sort(), [200, 409]);
    const losingPage = outcomes[0] === 409 ? p : b;
    await btn(losingPage, 'Review next pickup').waitFor();
    await shot(losingPage, 'race');
    await click(losingPage, 'Review next pickup');
    assert.equal((await read(p)).version, 2);
    const first = (await read(p)).pickups[0];
    assert.equal(first.quantity, 14);
    await claim(losingPage, first.volunteer === 'Volunteer A' ? 'Volunteer B' : 'Volunteer A');
    await losingPage.locator('dialog').waitFor({ state: 'hidden' });
    await click(p, 'Refresh workspace');
    await click(p, 'Pickups');
    await click(row(p, '14 sweaters'), 'Mark collected');
    await btn(row(p, '14 sweaters'), 'Change delivery').waitFor();
    await b.reload();
    await click(b, 'Open navigation');
    await click(b, 'Pickups');
    await click(row(b, '14 sweaters'), 'Record delivery');
    await click(row(p, '14 sweaters'), 'Change delivery');
    await field(p, 'New total requested').fill('6');
    await field(p, 'Asha Night').check();
    await p.getByRole('checkbox').check();
    await p.setViewportSize({ width: 360, height: 800 });
    await shot(p, 'review');
    await click(p, 'Confirm change');
    await txt(p, 'Delivery changed').waitFor();
    await shot(p, 'changed');
    await b.locator('dialog input[type=number]').fill('14');
    await b.getByLabel(/I checked the handoff/).check();
    await click(b, 'Save delivery');
    await b.locator('dialog').waitFor({ state: 'hidden' });
    await click(p, 'View pickups');
    const saved = await read(p);
    assert.equal(saved.version, 5);
    assert.equal(saved.pickups.filter((x) => x.revision).length, 2);
    await deliver(p, '6 sweaters', 6);
    await deliver(p, '8 sweaters', 8);
    await click(row(p, '10 sweaters'), 'Mark collected');
    await deliver(p, '10 sweaters', 10);
    const final = await read(p);
    assert.equal(
      final.requests.reduce((s, r) => s + r.delivered, 0),
      60,
    );
    assert.equal(final.requests.find((r) => r.id === 'n5').remaining, 2);
    await shot(p, 'receipts');
    const download = p.waitForEvent('download');
    await click(p, 'Export CSV');
    const csv = await readFile(await (await download).path(), 'utf8');
    assert.ok(csv.includes('"send"') && csv.includes('"keep"') && csv.includes('Display status'));
    await click(p, 'Open navigation');
    await click(p.getByRole('navigation', {name:'Main navigation'}), 'Overview');
    await click(p.locator('.item-line').filter({ hasText: 'Sweaters' }), '2 more needed');
    await p.getByText(/Our drive still needs 2 sweaters/).waitFor();
    await shot(p, 'draft');
    await p.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw Error('Unavailable');
          },
        },
      }),
    );
    await click(p, 'Copy collection message');
    await p.getByText(/copy it manually/).waitFor();
    assert.ok(final.activity.some((e) => e.kind === 'revise-run'));
    console.log('PASS: two browsers, preview, race, offer, old receipt, split, full deliveries, CSV and draft');
  }
  if (!awsDemo) {
    const p = await make(820),
      b = await make(1280);
    const post = async (page, type, data, status = 200) => {
      const response = await fetch(api(page) + '/actions', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: crypto.randomUUID(), type, ...data }),
      });
      assert.equal(response.status, status);
      return (await response.json()).workspace;
    };
    async function start() {
      await click(p, 'Share');
      await click(p, 'Bigger sample drive');
      await p.locator('dialog').waitFor({ state: 'hidden' });
      await txt(p, 'Delivery plan').waitFor();
    }
    async function setup(limited = false) {
      await start();
      const pickupBy = new Date(Date.now() + 1200000).toISOString();
      const w = await post(p, 'claim', {
        volunteer: '=Test',
        quantity: 14,
        requestId: 'n4',
        stockId: 's4',
        pickupBy,
      });
      await post(p, 'claim', { volunteer: 'Dev', quantity: 10, requestId: 'n5', stockId: 's4', pickupBy });
      await post(p, 'collect', { targetId: w.pickups[0].id });
      if (limited) await post(p, 'edit-request', { targetId: 'n5', quantity: 13, priority: 'Normal' });
      await click(p, 'Refresh workspace');
      await click(p, 'Pickups');
      await click(row(p, '14 sweaters'), 'Change delivery');
    }
    async function revise(total, site) {
      await field(p, 'New total requested').fill(total);
      await field(p, site).check();
      await p.getByRole('checkbox').check();
      await click(p, 'Confirm change');
      await txt(p, 'Delivery changed').waitFor();
      await click(p, 'View pickups');
    }
    await p.goto(url + '/?new=demo');
    await txt(p, 'Delivery plan').waitFor();
    await shot(p, 'tablet');
    for (const [name, file] of [['Collection points','collection'], ['Shelter requests','requests'],
      ['Pickups','pickups'], ['Activity','activity']]) {
      await click(p, name);
      await p.getByRole('heading', { name, exact: true }).waitFor();
      assert.equal(await p.getByRole('button', { name: 'All pickups', exact: true }).count(), 0);
      await shot(p, file);
    }
    await click(p.getByRole('navigation', {name:'Main navigation'}), 'Overview');
    await field(p, 'Filter matches by item').selectOption('Sweaters');
    await click(p, 'Try two volunteers');
    await field(p, 'Pick up by').fill(time());
    await click(p, 'Send both claims');
    await txt(p, 'Claim blocked').waitFor();
    await shot(p, 'demo-race');
    await click(p, 'Close');
    console.log('PASS demo race and all navigation pages');
    await setup(true);
    await b.goto(p.url());
    await click(b, 'Shelter requests');
    await click(b, 'Edit sweaters for Seva Community Home');
    await p.route(
      '**/actions',
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await revise('6', 'Asha Night');
    await click(b, 'Save changes');
    await b.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await read(p)).requests.find((r) => r.id === 'n4').quantity, 6);
    const back = (await read(p)).pickups.find((x) => x.status === 'return_due');
    assert.equal(back.quantity, 5);
    for (const n of [2, 5]) {
      await click(p, 'Record return');
      await p.locator('dialog input[type=number]').fill(String(n));
      await p.getByLabel(/I checked the handoff/).check();
      await click(p, 'Save return');
      await p.locator('dialog').waitFor({ state: 'hidden' });
      const state = await read(p);
      const repeated = await post(p, 'return-items', { targetId: back.id, totalReturned: n });
      assert.equal(repeated.version, state.version);
      assert.equal(state.stock.find((s) => s.id === 's4').available, n);
    }
    const download = p.waitForEvent('download');
    await click(p, 'Export CSV');
    const csv = await readFile(await (await download).path(), 'utf8');
    assert.ok(csv.includes('"\'=Test"') && csv.includes('"back"'));
    await deliver(p, '3 sweaters', 0);
    assert.equal((await read(p)).pickups.find((x) => x.revision?.leg === 'send').unaccounted, 3);
    console.log('PASS lost response, limited room, 2/2/5/5 returns, escaped CSV and zero receipt');
    await setup();
    await revise('0', 'Return all extra');
    assert.equal((await read(p)).pickups[0].unaccounted, 14);
    await start();
    await click(p.locator('.item-line').filter({ hasText: 'Sweaters' }), 'What if we collect more?');
    await field(p, 'Extra sweaters').fill('12');
    await post(p, 'edit-stock', { targetId: 's1', quantity: 90 });
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    await p.locator('dialog').waitFor({ state: 'hidden' });
    await click(p, '8 need help');
    await click(p, 'Reopen pickup');
    await click(p, 'Take over');
    await claim(p, 'Backup');
    await click(p, 'All pickups');
    await click(row(p, 'Backup'), 'Mark collected');
    await deliver(p, 'Backup', 5);
    await click(p, 'Record return');
    await p.locator('dialog input[type=number]').fill('3');
    await p.getByLabel(/I checked the handoff/).check();
    await click(p, 'Save return');
    await p.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await read(p)).stock.find((s) => s.id === 's2').available, 27);
    console.log('PASS full return, stale preview, jacket recovery');
    await click(p, 'Share');
    await click(p, 'New blank workspace');
    await txt(p, 'No shelter requests yet').waitFor();
    const blank = p.url();
    await p.reload();
    await txt(p, 'No shelter requests yet').waitFor();
    await start();
    await click(p, 'Claim 14 sweaters for Seva Community Home');
    await p.route('**/actions', (r) => r.abort(), { times: 1 });
    await claim(p, 'Test');
    await click(p, 'Check and retry');
    await p.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await read(p)).version, 2);
    await click(p, 'Claim 10 sweaters for Asha Night Shelter');
    await p.route(
      '**/actions',
      async (r) => {
        const res = await r.fetch();
        await new Promise((resolve) => setTimeout(resolve, 500));
        await r.fulfill({ response: res }).catch(() => {});
      },
      { times: 1 },
    );
    await claim(p, 'Test2');
    await p.evaluate((hash) => {
      location.hash = hash;
    }, new URL(blank).hash);
    await txt(p, 'No shelter requests yet').waitFor();
    assert.equal((await fetch(api(p))).status,403);
    await click(p,'Pickups');
    await txt(p,'No pickups yet').waitFor();
    console.log('PASS blank persistence, failed fetch retry and switching during a write');
  }
  assert.deepEqual(errors, []);
} finally {
  server?.kill();
  await browser.close();
  await rm(data, { recursive: true, force: true });
}
