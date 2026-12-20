// Full-frame editorial cards and captions, drawn in Chrome using our app's font.
import { readFileSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const esc = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const css = `
  * {box-sizing:border-box} body{margin:0;font-family:Anek,system-ui;color:#102b38}
  main{height:930px;background:#f5f3e9;padding:78px 110px;position:relative;overflow:hidden}
  .eyebrow{display:flex;justify-content:space-between;font-size:33px;font-weight:650;letter-spacing:3px;text-transform:uppercase;border-bottom:3px solid;padding-bottom:18px}
  h1{font-size:106px;line-height:1.02;letter-spacing:-3px;margin:70px 0 36px;max-width:1540px;text-wrap:balance}
  h2{font-size:60px;font-weight:550;margin:15px 0;line-height:1.16}
  .title{background:#073d52;color:#fff9ec}
  .title h1{font-size:205px;margin:65px 0 5px;letter-spacing:-7px}
  .title h2,.title .eyebrow,.accent{color:#ffcf89}
  .tiles{display:flex;gap:12px;margin-top:100px}
  .tiles i{width:72px;height:61px;border:3px solid #ffcf89;border-radius:6px;background:linear-gradient(90deg,transparent 26%,#ffcf89 26% 30%, transparent 30% 70%,#ffcf89 70% 74%,transparent 74%)}
  .line{border-top:2px solid #677e82;display:flex;justify-content:space-between;align-items:center;padding:30px 0;font-size:50px;line-height:1.1}
  .line b{font-size:56px;color:#126a50}
  .route{display:flex;gap:24px;align-items:center;font-size:54px;margin:72px 0}
  .route div{padding:35px 30px;background:#0a4c62;color:white;border-radius:12px;font-size:48px;font-weight:650}
  .route small{display:block;font-size:34px;font-weight:450;color:#ddedea}
  .route .db{background:#13604e}
  pre{background:#092e3c;color:#f6f4eb;margin:0;padding:34px 52px;border-radius:14px;font:37px/1.32 Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .code h1{font-size:84px;margin:44px 0 28px} .code pre{font-size:33px;line-height:1.28;padding:28px 48px}
  .url{font:42px/1.6 Menlo,monospace;margin-top:80px;color:#ffcf89}
  .caption{position:absolute;top:930px;left:0;width:1920px;height:150px;padding:12px 86px;display:grid;place-items:center;text-align:center;background:#072b39;color:white;font-size:45px;font-weight:550;line-height:1.1;text-wrap:balance}
  .label{position:absolute;top:8px;font-weight:700;letter-spacing:3px;font-size:29px;text-transform:uppercase;color:#16485b}
`;

function slide(card) {
  if (!card) return '<div class="label" style="left:40px">Coordinator</div><div class="label" style="left:1400px">Phone</div>';
  const { label, title, content, dark, code } = card;
  return `<main class="${dark ? 'title' : code ? 'code' : ''}"><div class="eyebrow"><span>WarmRoute</span><span>${label}</span></div>
    <h1>${title}</h1>${content}</main>`;
}

export const cards = {
  opening: { dark:true, label:'Winter Hacks  /  Blanket Run', title:'WarmRoute',
    content:'<h2>A passbook for donated blankets</h2><div class="tiles">' + '<i></i>'.repeat(20) + '</div>' },
  question: { label:'A campus blanket drive', title:'Two volunteers. One bag.',
    content:'<div class="line"><span>At the gate</span><b>Who has the blankets?</b></div><div class="line"><span>On the road</span><b>What if the shelter needs fewer?</b></div>' },
  promise: { label:'The handoff', title:'Follow the bag to the door.',
    content:'<div class="line"><span>Collection point</span><b>Count at pickup</b></div><div class="line"><span>Volunteer</span><b>Approve a new stop</b></div><div class="line"><span>Shelter</span><b>Confirm what arrived</b></div>' },
  architecture: { label:'AWS SAM  /  template.yaml', title:'From a tap to a saved count',
    content:'<div class="route"><div>Phone<small>or laptop</small></div>→<div>API Gateway<small>HTTP API</small></div>→<div>Lambda<small>Check the plan</small></div>→<div class="db">DynamoDB<small>Drive + passbook</small></div></div><h2>One transaction for both tables</h2>' },
  template: (resources) => ({ code:true, label:'AWS SAM  /  template.yaml', title:'The whole stack, one template',
    content:'<pre>' + esc(resources) + '</pre>' }),
  sam: (result) => ({ code:true, label:'Local build  /  AWS SAM CLI', title:'Run the packaged handler',
    content:'<pre>' + esc(result) + '</pre>' }),
  item: (line, live) => ({ label:(live ? 'DynamoDB' : 'Local ExtendDB') + '  /  passbook fields', title:'The damaged blanket',
    content:`<pre>${esc(JSON.stringify(line,null,2))}</pre>` }),
  close: (root) => ({ dark:true, label:'Winter Hacks  /  Blanket Run', title:'WarmRoute',
    content:'<h2>Try to make it lose a blanket.</h2><div class="url">' + esc(root) + '</div>' }),
};

export async function overlays(browser, tmp, marks) {
  const page = await browser.newPage({ viewport: {width:1920,height:1080} });
  const font = readFileSync('node_modules/@fontsource-variable/anek-latin/files/anek-latin-latin-wght-normal.woff2').toString('base64');
  for (const [i, mark] of marks.entries()) {
    await page.setContent(`<style>@font-face{font-family:Anek;src:url(data:font/woff2;base64,${font});font-weight:100 900}${css}</style>
      ${slide(mark.card)}<div class="caption">${esc(mark.text)}</div>`);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('main,.caption')].every(el=>el.scrollHeight<=el.clientHeight)), 'card or caption overflow ' + i);
    const file = join(tmp, 'caption' + i + '.png');
    await page.screenshot({ path:file + '.raw.png', omitBackground:true });
    // Chrome saves a fully opaque card as RGB and a caption over a clear stage as RGBA. ffmpeg's concat
    // drops frames when the pixel format changes mid-list, so every overlay is stored as RGBA.
    execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-y','-loglevel','error','-i',file + '.raw.png','-pix_fmt','rgba',file]);
  }
}

