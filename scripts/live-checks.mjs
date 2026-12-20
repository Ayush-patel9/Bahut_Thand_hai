// Checks a running WarmRoute and writes what it measured.
//   node scripts/live-checks.mjs --url https://<api-id>.execute-api.ap-south-1.amazonaws.com/ [--region ap-south-1]
//   node scripts/live-checks.mjs --local      (starts the built app on an in-memory ExtendDB, public-stack settings)
// It checks the storage the server reports, plays the whole story in a browser, sends 25 claims for 20 blankets,
// times 50 reads and 20 claims, reloads the drive, checks compression and cache headers, and confirms that an open
// drive can be created and a blank private drive cannot. The result file holds counts and timings only: no account
// IDs and no drive IDs.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { openStory, playStory, readDrive, readPassbook } from './story-scenario.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const local = args.includes('--local');
let site = option('--url')?.replace(/\/$/, '');
if (!site && !local) throw new Error('Give --url <AppUrl> or --local');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const out = option('--out') ?? `docs/evidence/${local ? 'local' : 'live'}-${today}.json`;

let database, server;
if (local) {
  const { startLocalDatabase } = await import('./local-database.mjs');
  const { createWorkspaceTable } = await import('./create-table.mjs');
  database = await startLocalDatabase({ memory: true });
  Object.assign(process.env, database.environment);
  await createWorkspaceTable();
  server = spawn(process.execPath, ['server/http.mjs'], {
    env: { ...process.env, WARMROUTE_DEMO_ONLY: 'true', WARMROUTE_SWEEP_MS: '0', PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = await once(server.stdout, 'data');
  site = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
}

const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]; };
const timed = async (run) => { const from = performance.now(); const result = await run(); return { ms: performance.now() - from, result }; };
let throttled = 0;
async function call(path, body) {
  const response = await fetch(site + path, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (response.status === 429) throttled++;
  return { status: response.status, data: await response.json().catch(() => ({})), headers: response.headers };
}
const createDrive = async (mode) => {
  const { status, data } = await call('/api/workspaces', { mode });
  assert.equal(status, 201, `create ${mode}: ${status} ${data.error ?? ''}`);
  return data;
};

const report = { date: new Date().toISOString(), target: local ? 'local (built app, ExtendDB in memory, DemoOnly=true)' : 'deployed',
  region: option('--region') ?? (local ? 'local' : process.env.AWS_REGION ?? null),
  code: execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim(), checks: {} };
let browser;
try {
  // Storage, and the public stack's rule on drives.
  const health = await call('/api/health');
  report.checks.storage = health.data.storage;
  assert.equal(health.status, 200);
  if (!local) {
    assert.equal(health.data.storage, 'Amazon DynamoDB');
    assert.equal(health.data.commit, report.code, 'deployed commit must match HEAD');
    report.checks.commit = health.data.commit;
  }
  assert.equal((await call('/api/workspaces', { mode: 'empty' })).status, 403, 'a blank private drive is refused');
  await createDrive('own');
  report.checks.drives = { ownCreated: true, blankPrivateRefused: true };

  // Compression and cache headers on the page and a script.
  const page = await fetch(site + '/', { headers: { 'accept-encoding': 'br, gzip' } });
  const html = await fetch(site + '/', { headers: { 'accept-encoding': 'identity' } }).then((r) => r.text());
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  const asset = await fetch(site + script, { headers: { 'accept-encoding': 'br, gzip' } });
  assert.ok(['br', 'gzip'].includes(asset.headers.get('content-encoding')), 'scripts are compressed');
  assert.match(asset.headers.get('cache-control'), /immutable/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  report.checks.compression = { page: page.headers.get('content-encoding'), script: asset.headers.get('content-encoding'), scriptCache: asset.headers.get('cache-control') };

  // 25 claims for one blanket each, at once, against 20. Every one is answered; never more than 20 promised.
  const storm = await createDrive('story');
  const pickupBy = new Date(Date.now() + 1800000).toISOString();
  const tap = async (i) => {
    const body = { id: randomUUID(), type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 1, volunteer: `Volunteer ${i + 1}`, pickupBy };
    for (let attempt = 0; attempt < 7; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 700));
      const answer = await call(`/api/workspaces/${storm.id}/actions`, body).catch(() => null);
      if (answer?.status === 200) return 'yes';
      if (answer?.status === 409 && !answer.data.retry) return 'no';
    }
    return 'unsent';
  };
  const burst = await timed(() => Promise.all(Array.from({ length: 25 }, (_, i) => tap(i))));
  const answers = burst.result;
  const stormBook = await readPassbook(site, storm.id);
  const counted = stormBook.tally.lots.find((lot) => lot.stockId === 'lot-blankets');
  report.checks.taps = { sent: 25, logged: 20, accepted: answers.filter((a) => a === 'yes').length, refused: answers.filter((a) => a === 'no').length,
    unsent: answers.filter((a) => a === 'unsent').length, allAnsweredMs: Math.round(burst.ms), tallyOk: stormBook.tally.ok, counted: counted.counted };
  assert.ok(report.checks.taps.accepted <= 20, 'never more than 20 promised');
  assert.equal(report.checks.taps.accepted + report.checks.taps.refused + report.checks.taps.unsent, 25);
  assert.equal(stormBook.tally.ok, true);
  assert.deepEqual([report.checks.taps.accepted, report.checks.taps.refused, report.checks.taps.unsent, counted.counted], [20, 5, 0, 20]);
  assert.equal(Object.keys(counted.holders).filter((key) => key.startsWith('held:')).length, 20);

  // 50 sequential reads and 20 claims, warm.
  const timing = await createDrive('demo');
  await call(`/api/workspaces/${timing.id}`);
  const reads = [];
  for (let i = 0; i < 50; i++) {
    const { ms, result } = await timed(() => call(`/api/workspaces/${timing.id}`));
    assert.equal(result.status, 200);
    assert.equal(result.data.workspace.version, timing.workspace.version);
    reads.push(ms);
  }
  const claims = [];
  for (let i = 0; i < 20; i++) {
    const fresh = await createDrive('story');
    const { ms, result } = await timed(() => call(`/api/workspaces/${fresh.id}/actions`, { id: randomUUID(), type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 20, volunteer: 'Priya', pickupBy }));
    assert.equal(result.status, 200);
    claims.push(ms);
  }
  const round = (n) => Math.round(n);
  report.checks.timing = { reads: { n: 50, p50: round(percentile(reads, 50)), p95: round(percentile(reads, 95)) }, claims: { n: 20, p50: round(percentile(claims, 50)), p95: round(percentile(claims, 95)) } };

  // The whole story in a browser, then a reload keeps the data.
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({ channel: 'chrome' });
  // What a first visit downloads before the story is on screen, compressed, fonts included (plan 9.3: at most 250 KB).
  report.checks.firstScreen = {};
  for (const language of ['en', 'hi', 'bn']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await context.addInitScript((code) => localStorage.setItem('warmroute-language', code), language);
    const first = await context.newPage();
    const sizes = [];
    first.on('requestfinished', (request) => { if (!new URL(request.url()).pathname.startsWith('/api/')) sizes.push(request.sizes().then((size) => size.responseBodySize)); });
    await first.goto(site + '/?new=story');
    await first.getByTestId('statement').waitFor();
    await first.waitForLoadState('networkidle');
    report.checks.firstScreen[language] = { bytes: (await Promise.all(sizes)).reduce((sum, n) => sum + n, 0) };
    await context.close();
  }
  const tab = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  tab.setDefaultTimeout(20000);
  const id = await openStory(tab, site);
  if (!local) assert.equal(await tab.locator('.release-info').innerText(), 'Amazon DynamoDB · ' + report.code);
  await playStory(tab);
  const before = await readDrive(site, id);
  await tab.reload();
  await tab.getByTestId('statement').waitFor();
  assert.equal(await tab.getByTestId('statement-total').textContent(), '20 of 20');
  const after = await readDrive(site, id);
  assert.equal(after.version, before.version, 'a reload changes nothing');
  const book = await readPassbook(site, id);
  assert.equal(book.tally.ok, true);
  assert.equal(book.lines.length, after.version);
  const receipts = after.pickups.filter(p => p.stockId === 'lot-blankets' && p.status === 'delivered')
    .map(({ requestId, received, writtenOff }) => [requestId, received, writtenOff ?? 0]).sort();
  assert.deepEqual(receipts, [['need-asha', 7, 1], ['need-seva', 12, 0]]);
  report.checks.story = { receipts, finished: true, tallyOk: book.tally.ok, lines: book.lines.length, reloadKeptVersion: true };
  report.checks.throttled = throttled;
  await mkdir('docs/evidence', { recursive: true });
  assert.doesNotMatch(JSON.stringify(report), /arn:[a-z-]+:|\d{12}|#workspace=|\/workspaces\//);
  await writeFile(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.checks, null, 2));
  console.log(`PASS live checks; wrote ${out}`);
} finally {
  await browser?.close();
  server?.kill();
  if (server) await once(server, 'exit').catch(() => {});
  await database?.stop();
}
