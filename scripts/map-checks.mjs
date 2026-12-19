// Isolated demo with street tiles blocked to exercise offline rendering.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await mkdtemp(join(tmpdir(),'warmroute-map-'));
const server = spawn(process.execPath,['server/http.mjs'], {
  env:{...process.env, WARMROUTE_TABLE:'', DYNAMODB_ENDPOINT:'', WARMROUTE_DATA_DIR:dir, PORT:'0'},
  stdio:['ignore','pipe','inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout,'data');
  const origin = 'http://localhost:'+String(line).match(/127\.0\.0\.1:(\d+)/)[1];
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.setDefaultTimeout(7000);
  await page.route('https://tile.openstreetmap.org/**',route=>route.abort());
  await page.goto(origin + '/?new=demo');
  await page.getByRole('button',{name:'Dispatch',exact:true}).first().click();
  const panel=page.locator('.shortages');
  await panel.getByText('Mapped 76').waitFor();
  await panel.getByText(/Street tiles unavailable/).waitFor();
  await panel.locator('canvas').waitFor();
  await panel.locator('.need-pin').filter({hasText:'36'}).click();
  await panel.getByText('Yamuna Night Shelter').waitFor();
  await panel.getByLabel('All priorities').selectOption('Urgent');
  await panel.getByText('Mapped 36').waitFor();
  assert.equal(await panel.locator('.need-pin').count(),1);
  await panel.getByLabel('All priorities').selectOption('');
  await page.setViewportSize({width:390,height:844});
  await panel.getByLabel('Item category').selectOption('Jackets');
  await panel.getByText('Mapped 23').waitFor();
  await panel.locator('.need-list button').press('Enter');
  await panel.getByText('Umeed Transit Home').waitFor();
  await panel.getByText('Fit all').click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await panel.getByLabel('Item category').selectOption('Winter kits');
  await panel.getByText('Mapped 0').waitFor();
  assert.equal(await panel.locator('.need-map').count(),0);
  await page.setViewportSize({width:1280,height:850});
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await click('Shelter requests');
  await click('Edit blankets for Yamuna Night Shelter');
  await page.locator('.map-entry summary').click();
  await page.getByLabel('Latitude').fill('');
  await click('Save changes');
  assert.ok(await page.getByLabel('Latitude').evaluate(el=>!el.validity.valid));
  await page.getByLabel('Longitude').fill('');
  await click('Save changes');
  await page.locator('dialog').waitFor({state:'hidden'});
  await click('Dispatch');
  await panel.getByText('Mapped 40').waitFor();
  await panel.locator('summary').filter({hasText:'Without location · 36'}).click();
  await panel.getByText('Yamuna Night Shelter').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS shortage heatmap, offline tiles, filters, markers, keyboard and mobile');
}finally{
  await browser?.close();
  server.kill();
  await rm(dir,{recursive:true,force:true});
}
