// scripts/film-demo.mjs: records several real browser windows at once and lays them out on one 1920x1080 stage.
// Run directly, it films the 20-blanket story on the built app (or WARMROUTE_URL): a laptop and a phone, every press
// a real API call. Output in .work/film/: warmroute-demo-silent.mp4, warmroute-demo.srt, one still per step.
// Needs ffmpeg (FFMPEG=/path/to/ffmpeg if it is not on PATH).
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

export async function film({ chromium, launch = {}, out: folder, stage, scenario }) {
  // ffmpeg reads the frame lists' paths relative to each list, so every path is absolute.
  const out = resolve(folder);
  const tmp = join(out, '.frames'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const browser = await chromium.launch(launch);
  const views = {};
  for (const [name, v] of Object.entries(stage.views)) {
    const context = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: v.dpr ?? 2, isMobile: !!v.mobile, hasTouch: !!v.mobile, reducedMotion: 'no-preference' });
    const page = await context.newPage(); await page.goto(v.url); await page.evaluate(() => document.fonts.ready);
    const cdp = await context.newCDPSession(page); const frames = []; mkdirSync(join(tmp, name));
    cdp.on('Page.screencastFrame', (f) => { const file = join(tmp, name, `${String(frames.length).padStart(5, '0')}.jpg`); writeFileSync(file, Buffer.from(f.data, 'base64')); frames.push({ file, t: f.metadata.timestamp }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
    views[name] = { ...v, page, cdp, frames };
  }
  const size = (v) => ({ maxWidth: v.viewport.width * (v.dpr ?? 2), maxHeight: v.viewport.height * (v.dpr ?? 2) });
  for (const v of Object.values(views)) await v.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, ...size(v) });
  const start = Date.now() / 1000; const marks = [];
  const say = async (text, seconds) => { marks.push({ text, from: Date.now() / 1000 - start, to: null }); if (marks.length > 1) marks.at(-2).to ??= marks.at(-1).from; await new Promise((r) => setTimeout(r, seconds * 1000)); };
  await scenario({ pages: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.page])), say });
  const length = Date.now() / 1000 - start; marks.at(-1).to = length;
  for (const [name, v] of Object.entries(views)) {
    await v.cdp.send('Page.stopScreencast');
    if (!v.frames.length) { const file = join(tmp, name, '00000.jpg'); await v.page.screenshot({ path: file, type: 'jpeg', quality: 92 }); v.frames.push({ file, t: start }); }
  }
  // Captions are rendered by the browser, so Hindi shapes correctly and ffmpeg needs no text support.
  const cap = await browser.newPage({ viewport: { width: 1920, height: 120 } });
  for (const [i, m] of marks.entries()) { await cap.setContent(`<body style="margin:0;height:120px;display:grid;place-items:center;font:600 40px ${stage.font ?? 'system-ui'};color:${stage.ink ?? '#15252d'}">${m.text}</body>`); await cap.screenshot({ path: join(tmp, `cap${i}.png`), omitBackground: true }); }
  await browser.close();
  const inputs = [], chain = []; let k = 0;
  inputs.push('-f', 'lavfi', '-i', `color=c=${stage.background ?? '0xe9f0ee'}:s=1920x1080:r=30:d=${length.toFixed(3)}`); k++;
  let last = '0:v';
  for (const [name, v] of Object.entries(views)) {
    const list = v.frames.map((f, i) => { const from = i ? f.t : start; const to = v.frames[i + 1]?.t ?? start + length; return `file '${f.file}'\nduration ${Math.max(0.001, to - Math.max(from, start)).toFixed(4)}`; }).join('\n');
    const file = join(tmp, `${name}.txt`); writeFileSync(file, `${list}\nfile '${v.frames.at(-1).file}'\n`);
    // Chrome sends some frames at another pixel ratio: keep one filter graph and scale every frame on its own.
    inputs.push('-reinit_filter', '0', '-f', 'concat', '-safe', '0', '-i', file);
    chain.push(`[${k}:v]fps=30,scale=${v.at.w}:${v.at.h}:flags=lanczos:eval=frame,setsar=1[v${k}]`, `[${last}][v${k}]overlay=${v.at.x}:${v.at.y}:eof_action=repeat[o${k}]`); last = `o${k}`; k++;
  }
  for (const [i, m] of marks.entries()) { inputs.push('-i', join(tmp, `cap${i}.png`)); chain.push(`[${last}][${k}:v]overlay=0:930:enable='between(t,${m.from.toFixed(2)},${m.to.toFixed(2)})'[o${k}]`); last = `o${k}`; k++; }
  const mp4 = join(out, 'warmroute-demo-silent.mp4');
  execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', chain.join(';'), '-map', `[${last}]`, '-t', length.toFixed(3), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', mp4]);
  const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ',');
  writeFileSync(join(out, 'warmroute-demo.srt'), marks.map((m, i) => `${i + 1}\n${stamp(m.from)} --> ${stamp(m.to)}\n${m.text}\n`).join('\n'));
  if (!process.env.KEEP_FRAMES) rmSync(tmp, { recursive: true, force: true });
  return { mp4, length, marks };
}

// The story on two screens. The race, the change and the counts are real: whoever wins the race is filmed.
async function main() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { next, readDrive, stepOf, waitStep, visit } = await import('./story-scenario.mjs');
  const out = '.work/film';
  mkdirSync(join(out, 'stills'), { recursive: true });
  let site = process.env.WARMROUTE_URL?.replace(/\/$/, '');
  let server, database;
  if (!site) {
    // The same storage the public stack uses: the DynamoDB API (ExtendDB in memory), the drive and its passbook
    // written in one transaction. So what the film shows is what the captions say.
    const { startLocalDatabase } = await import('./local-database.mjs');
    const { createWorkspaceTable } = await import('./create-table.mjs');
    database = await startLocalDatabase({ memory: true });
    Object.assign(process.env, database.environment);
    await createWorkspaceTable();
    server = spawn(process.execPath, ['server/http.mjs'], { env: { ...process.env, WARMROUTE_DEMO_ONLY: 'true', WARMROUTE_SWEEP_MS: '0', PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
    const [line] = await once(server.stdout, 'data');
    site = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }
  try {
    const created = await fetch(`${site}/api/workspaces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'story' }) }).then((r) => r.json());
    const id = created.id;
    // A still waits until every drawn blanket has finished sliding, so each row shows its own count.
    const still = async (page, name) => {
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 5000 });
      await page.screenshot({ path: join(out, 'stills', `${name}.png`) });
    };
    const result = await film({
      chromium, launch: { channel: 'chrome' }, out,
      stage: {
        font: "'Noto Sans', system-ui, sans-serif",
        views: {
          laptop: { url: `${site}/#workspace=${id}`, viewport: { width: 1180, height: 760 }, dpr: 1.5, at: { x: 40, y: 60, w: 1280, h: 824 } },
          phone: { url: `${site}/#workspace=${id}`, viewport: { width: 390, height: 800 }, dpr: 2, mobile: true, at: { x: 1400, y: 60, w: 402, h: 824 } },
        },
      },
      scenario: async ({ pages: { laptop, phone }, say }) => {
        laptop.setDefaultTimeout(20000); phone.setDefaultTimeout(20000);
        await laptop.getByTestId('statement').waitFor();
        await say('For student groups taking donated blankets to night shelters.', 3);
        await still(laptop, '1-twenty-at-the-gate');
        await say('20 blankets at Hostel Gate. Seva Community Home asked for all 20.', 4);
        await next(laptop);
        const drive = await readDrive(site, id);
        const run = drive.pickups.find((p) => p.stockId === 'lot-blankets' && p.status === 'claimed');
        await say(`Two volunteers' claims go in at once. One wins: this time, ${run.volunteer}.`, 3);
        await still(laptop, '2-one-winner');
        await visit(phone, `${site}/#workspace=${id}&run=${run.id}`);
        await phone.getByTestId('run-card').waitFor();
        await say('The winner’s phone: one run, one button.', 3);
        await phone.getByTestId('run-main').click();
        await phone.locator('[data-testid=run-card][data-state=road]').waitFor();
        await waitStep(laptop, 2, 6000);
        await still(laptop, '3-on-the-road');
        await say('On the road with all 20. Seva calls: 12 is enough now.', 4);
        await next(laptop);
        await phone.locator('[data-testid=run-card][data-state=change]').waitFor();
        await still(phone, '4-change-on-the-phone');
        await say('The change waits on the driver’s phone. Nothing moves until they answer.', 5);
        await phone.getByTestId('run-main').click();
        await waitStep(laptop, 4, 6000);
        await still(laptop, '5-two-stops');
        await say('Yes: 12 stay for Seva, 8 go to Asha Night Shelter.', 4);
        for (const [shelter, count] of [['need-seva', null], ['need-asha', 7]]) {
          await visit(phone, `${site}/#workspace=${id}&receive=${shelter}`);
          await phone.getByTestId('receive-card').waitFor();
          if (count !== null) {
            await phone.getByTestId('receive-count').fill(String(count));
            await phone.getByLabel('What is wrong with the rest?').selectOption('Damaged');
            await still(phone, '6-counted-at-the-door');
            await say('Asha counts 7 and marks one damaged.', 3);
          } else await say('Each shelter counts what arrived. Seva: 12.', 3);
          await phone.getByTestId('receive-confirm').click();
          await phone.getByRole('heading', { name: 'Nothing is on the way right now.' }).waitFor();
        }
        await laptop.waitForFunction(() => document.querySelector('section.story')?.dataset.step === '6', null, { timeout: 8000 });
        await say('The damaged one is written off. The passbook keeps the line.', 3);
        await next(laptop);
        await laptop.getByTestId('stamp').waitFor();
        await still(laptop, '7-hisaab-barabar');
        await say('20 left the shelf. 12 + 7 + 1. हिसाब बराबर: the accounts match.', 5);
        await laptop.getByTestId('story-dare').click();
        await laptop.getByTestId('storm-open').click();
        await say('Then 25 taps for 20 blankets, in the same moment.', 2);
        await laptop.getByTestId('storm-go').click();
        await laptop.getByTestId('storm-result').waitFor({ timeout: 30000 });
        await still(laptop, '8-twenty-five-taps');
        const text = await laptop.getByTestId('storm-result').textContent();
        const [, accepted, refused] = text.match(/(\d+) got one\. (\d+) were told/) ?? [];
        await say(`${accepted} got one. ${refused} were told none were left. Nobody was promised the 21st.`, 5);
        await say('Each change saves the drive and its passbook line in one DynamoDB transaction.', 4);
        await say('On AWS: API Gateway, Lambda and DynamoDB, from one SAM template.', 3);
        console.log('story step at the end:', await stepOf(laptop), '| taps:', accepted, 'yes,', refused, 'no');
      },
    });
    console.log(`wrote ${result.mp4} (${result.length.toFixed(1)} s) and ${result.marks.length} captions`);
  } finally {
    server?.kill();
    if (server) await once(server, 'exit').catch(() => {});
    await database?.stop();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
