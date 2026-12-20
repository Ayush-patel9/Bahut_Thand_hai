// scripts/film-demo.mjs: records several real browser windows at once and lays them out on one 1920x1080 stage.
// Run directly, it films the 20-blanket story on the built app (or WARMROUTE_URL): a laptop and a phone, every press
// a real API call. Output in .work/film/: warmroute-demo-silent.mp4, warmroute-demo.srt, one still per step.
// Needs ffmpeg (FFMPEG=/path/to/ffmpeg if it is not on PATH).
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { cards, overlays } from './film-cards.mjs';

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
  const say = async (text, seconds, card = null) => { marks.push({ text, card, from: Date.now() / 1000 - start, to: null }); if (marks.length > 1) marks.at(-2).to ??= marks.at(-1).from; await new Promise((r) => setTimeout(r, seconds * 1000)); };
  try { await scenario({ pages: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.page])), say }); } catch (error) { await browser.close(); throw error; }
  const length = Date.now() / 1000 - start; marks.at(-1).to = length;
  for (const [name, v] of Object.entries(views)) {
    await v.cdp.send('Page.stopScreencast');
    if (!v.frames.length) { const file = join(tmp, name, '00000.jpg'); await v.page.screenshot({ path: file, type: 'jpeg', quality: 92 }); v.frames.push({ file, t: start }); }
  }
  const timeline = marks.map(({text,from,to}) => ({text,from,to}));
  writeFileSync(join(out,'timeline.json'),JSON.stringify(timeline,null,2));
  writeFileSync(join(out,'voiceover.md'),'# WarmRoute narration\n\n'+timeline.map(m=>m.from.toFixed(1)+' s  '+m.text).join('\n\n')+'\n');
  console.log('Captured',length.toFixed(1),'seconds');
  try { await overlays(browser,tmp,marks); } finally { await browser.close(); }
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
  const captions = join(tmp,'captions.txt');
  writeFileSync(captions,marks.map((m,i)=>`file '${join(tmp,'caption'+i+'.png')}'\nduration ${(m.to-(i?m.from:0)).toFixed(5)}`).join('\n')
    + `\nfile '${join(tmp,'caption'+(marks.length-1)+'.png')}'\n`);
  inputs.push('-f','concat','-safe','0','-i',captions);
  chain.push(`[${k}:v]format=rgba,fps=30[cap]`,`[${last}][cap]overlay=0:0:format=auto,format=yuv420p[full]`);
  last='full';
  const mp4 = join(out, 'warmroute-demo-silent.mp4');
  execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', chain.join(';'), '-map', `[${last}]`, '-t', length.toFixed(3), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset','veryfast','-crf', '18', '-movflags', '+faststart', mp4]);
  const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ',');
  writeFileSync(join(out, 'warmroute-demo.srt'), marks.map((m, i) => `${i + 1}\n${stamp(m.from)} --> ${stamp(m.to)}\n${m.text}\n`).join('\n'));
  if (!process.env.KEEP_FRAMES) rmSync(tmp, { recursive: true, force: true });
  return { mp4, length, marks };
}

// The story on two screens. The race, the change and the counts are real: whoever wins the race is filmed.
async function main() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { next, readDrive, readPassbook, waitStep, visit } = await import('./story-scenario.mjs');
  const out = '.work/film';
  mkdirSync(join(out, 'stills'), { recursive: true });
  let site = process.env.WARMROUTE_URL?.replace(/\/$/, '');
  const samEnv = {...process.env,SAM_CLI_TELEMETRY:'0'};
  const validated = execFileSync('sam',['validate','--lint','--region','ap-south-1'],{encoding:'utf8',env:samEnv});
  assert.match(validated,/template\.yaml is a valid SAM Template/);
  const buildOutput = execFileSync('sam',['build'],{encoding:'utf8',env:samEnv});
  const passed = execFileSync(process.execPath,['scripts/package-checks.mjs'],{encoding:'utf8'});
  assert.match(buildOutput,/Build Succeeded/);
  assert.match(passed,/SAM artifact handler passed/);
  // The resources exactly as template.yaml declares them, one line each.
  const template = readFileSync('template.yaml','utf8');
  const resources = [...template.split(/^Resources:$/m)[1].split(/^Outputs:$/m)[0].matchAll(/^  (\w+):\n    Type: (\S+)/gm)];
  assert.ok(resources.some(r=>r[2]==='AWS::Serverless::Function') && resources.some(r=>r[2]==='AWS::Serverless::HttpApi'));
  const stack = '# template.yaml, Resources\n' + resources.map(([,name,type])=>name.padEnd(19)+type).join('\n') +
    '\n\n' + template.match(/^      Runtime: .+$/m)[0].trim() + '\n' + template.match(/^      Handler: .+$/m)[0].trim();
  const build = '$ sam validate --lint\ntemplate.yaml is a valid SAM Template\n\n$ sam build\n' + buildOutput.match(/Build Succeeded/)[0] +
    '\n\n$ node scripts/package-checks.mjs\n' + passed.trim();
  let server;
  if (!site) {
    server = spawn(process.execPath, ['scripts/preview-sam.mjs'], {
      env: { ...process.env, PORT:'0' }, stdio: ['ignore','pipe','inherit'] });
    const [line] = await once(server.stdout, 'data');
    site = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }
  try {
    const health = await fetch(site+'/api/health').then(r=>r.json());
    assert.equal(health.commit,execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim());
    if (process.env.WARMROUTE_URL) assert.equal(health.storage,'Amazon DynamoDB');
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
        const live = Boolean(process.env.WARMROUTE_URL);
        await say('It’s December. Your student group is taking donated blankets to night shelters.', 6, cards.opening);
        await say('Two volunteers answer the same group chat. Who actually picked up the bag?', 6, cards.question);
        await say('WarmRoute follows each blanket from the shelf to the person who counts it at the door.', 7, cards.promise);
        await still(laptop, '1-twenty-at-the-gate');
        await say('Here are twenty blankets at Hostel Gate. Seva Community Home has asked for all twenty.', 6);
        await say('Priya and Ravi both try to take the same bundle.', 4);
        await next(laptop);
        // The winner arrives before the second volunteer's jacket reservation.
        await laptop.locator('[data-testid=story-next]:enabled').waitFor();
        const drive = await readDrive(site, id);
        const run = drive.pickups.find(p => p.stockId === 'lot-blankets' && p.status === 'claimed');
        const other = drive.pickups.find(p => p.stockId === 'lot-jackets');
        assert.equal(run.quantity, 20);
        assert.notEqual(other.volunteer, run.volunteer);
        await say(`This time, ${run.volunteer} wins. ${other.volunteer} gets the jackets. Only one person holds the blankets.`, 6);
        await still(laptop, '2-one-winner');
        await visit(phone, `${site}/#workspace=${id}&run=${run.id}`);
        await phone.getByTestId('pickup-count').waitFor();
        await say('The driver counts at pickup. Anything missing here stays on the collection point’s books.', 6);
        await phone.getByTestId('run-main').click();
        await phone.locator('[data-testid=run-card][data-state=road]').waitFor();
        await waitStep(laptop, 2, 7000);
        await still(laptop, '3-on-the-road');
        await say('All twenty are on the road when Seva calls. Another group got there first. Twelve will do.', 7);
        await next(laptop);
        await phone.locator('[data-testid=run-card][data-state=change]').waitFor();
        await still(phone, '4-change-on-the-phone');
        await say('Asha Night Shelter still needs blankets. The coordinator proposes a second stop.', 6);
        await say('Look at the count. All twenty stay with the driver until they stop and say yes.', 6);
        await phone.getByTestId('run-main').click();
        await waitStep(laptop, 4, 7000);
        await still(laptop, '5-two-stops');
        await say('Now the bag has two destinations. Twelve for Seva and eight for Asha.', 6);
        for (const [shelter, count] of [['need-seva', null], ['need-asha', 7]]) {
          await visit(phone, `${site}/#workspace=${id}&receive=${shelter}`);
          await phone.getByTestId('receive-card').waitFor();
          if (count !== null) {
            await phone.getByTestId('receive-count').fill(String(count));
            await phone.getByLabel('What is wrong with the rest?').selectOption('Damaged');
            await still(phone, '6-counted-at-the-door');
            await say('At Asha, one blanket is torn. They count seven usable blankets and mark the damage.', 6);
          } else await say('At the first door, the shelter counts and confirms all twelve.', 5);
          await phone.getByTestId('receive-confirm').click();
          await phone.getByRole('heading', { name: 'Nothing is on the way right now.' }).waitFor();
        }
        await laptop.waitForFunction(() => document.querySelector('section.story')?.dataset.step === '6', null, {timeout:8000});
        await say('The damaged blanket stays visible. The coordinator writes it off with a reason.', 5);
        await next(laptop);
        await laptop.getByTestId('stamp').waitFor();
        await still(laptop, '7-hisaab-barabar');
        await say('Twenty left the shelf. Twelve, seven and one. Hisaab barabar. The accounts match.', 7);
        const { lines, tally } = await readPassbook(site, id);
        assert.equal(tally.ok, true);
        const last = lines.at(-1);
        const move = last.moves.find(m=>m.to==='lost');
        assert.equal(move.units, 1);
        const fields = { version:last.version, kind:last.kind, stockId:move.stockId, to:move.to, units:move.units };
        await laptop.getByTestId('story-dare').click();
        await laptop.getByTestId('storm-open').click();
        await say('Try to break it. This browser simulates twenty-five volunteers on a fresh drive.', 6);
        await say('Each asks for one blanket, all at once. There are only twenty.', 4.5);
        await laptop.getByTestId('storm-go').click();
        await laptop.getByTestId('storm-result').waitFor({ timeout:30000 });
        await still(laptop, '8-twenty-five-taps');
        const text = await laptop.getByTestId('storm-result').textContent();
        assert.match(text,/20 got one\. 5 were told none were left/);
        assert.match(text,/20 of 20 accounted for/);
        await say('Twenty got one. Five were turned away. The passbook still accounts for all twenty.', 6);
        await say('How does that work? We built the app with the AWS Serverless Application Model.', 6, cards.architecture);
        await say(live ? 'API Gateway sends requests to Lambda. The function checks the plan before saving.' :
          'The template connects API Gateway to a Lambda function that checks the plan.', 6, cards.template(stack));
        await say(live ? 'These checks exercise the packaged handler. This story ran on the deployed stack.' :
          'We ran that packaged handler locally, with ExtendDB providing the DynamoDB interface.', 7, cards.sam(build));
        await say('Each save checks the drive version and writes two things together. The updated drive and a passbook line.', 8, cards.architecture);
        await say('Here’s the actual write-off line. If another claim won first, the transaction would fail and the app would check again.', 8, cards.item(fields,live));
        await laptop.keyboard.press('Escape');
        await say('Tally now adds up the lines from the beginning. The stamp appears only if the counts agree.', 7);
        const destination = live ? site + '/?new=story' : 'github.com/Ayush-patel9/Bahut_Thand_hai';
        await say('The people and shelters are fictional. The counts came from the running app.', 5.5, cards.close(destination));
        await say('Open the story and try to make it lose a blanket.', 5, cards.close(destination));
        const evidence = {
          date:new Date().toISOString(), code: health.commit, storage:health.storage, target:live?'AWS':'Local SAM artifact with ExtendDB',
          winner:run.volunteer, other:other.volunteer, blankets:run.quantity, jackets:other.quantity,
          taps:text.split(' Answered')[0], passbook:fields, through:tally.through, tally:tally.ok,
          holders:tally.lots.find(l => l.stockId === 'lot-blankets').holders,
          build, tools:{node:process.version,sam:execFileSync('sam',['--version'],{encoding:'utf8'}).trim()},
        };
        assert.doesNotMatch(JSON.stringify(evidence),/arn:[a-z-]+:|\d{12}|#workspace=|\/workspaces\//);
        writeFileSync(join(out,'recording.json'),JSON.stringify(evidence,null,2)+'\n');
      },
    });
    console.log(`wrote ${result.mp4} (${result.length.toFixed(1)} s) and ${result.marks.length} captions`);
  } finally {
    server?.kill();
    if (server) await once(server, 'exit').catch(() => {});

  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
