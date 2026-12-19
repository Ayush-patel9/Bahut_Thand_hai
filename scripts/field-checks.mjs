// Isolated test drive. Set LIVE_FIELD_CHECKS=1 to check only public city coordinates.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await mkdtemp(join(tmpdir(),'warmroute-field-'));
const server = spawn(process.execPath,['server/http.mjs'], {
  env:{...process.env, WARMROUTE_TABLE:'', DYNAMODB_ENDPOINT:'', WARMROUTE_DATA_DIR:dir, PORT:'0'},
  stdio:['ignore','pipe','inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout,'data');
  const origin = 'http://localhost:'+String(line).match(/127\.0\.0\.1:(\d+)/)[1];
  const api = origin+'/api/workspaces';
  const post = async (path,data,key) => {
    const res = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',...(key && {authorization:'Bearer '+key})},body:JSON.stringify(data)});
    const result=await res.json();
    assert.ok(res.ok,result.error);
    return result;
  };
  const {id,key} = await post(api,{mode:'empty'});
  const url=origin+'/#workspace='+id;
  const driver=randomUUID(), stockId=randomUUID(), requestId=randomUUID();
  let version=1;
  const act=async(type,fields,token=key)=>{
    const {workspace}=await post(api+'/'+id+'/actions',{type,id:randomUUID(),planVersion:version,...fields},token);
    version=workspace.version;
  };
  const row={item:'Blankets',area:'Central',quantity:10};
  await act('add-stock',{...row,id:stockId,name:'Campus',inspected:true});
  await act('add-request',{...row,id:requestId,name:'City Shelter',mapPoint:[28.68,77.22],priority:'Urgent',neededBy:new Date(Date.now()+10800000).toISOString()});
  await act('invite',{inviteRole:'volunteer',key:driver});
  browser=await chromium.launch({channel:'chrome'});
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,permissions:['notifications']});
  const page=await ctx.newPage();
  page.setDefaultTimeout(8000);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',r=>{if(r.url().startsWith('https:'))console.log('Request failed',new URL(r.url()).host,r.failure()?.errorText)});
  const dispatch=async()=>{
    await page.getByText('Delivery plan',{exact:true}).waitFor();
    await click('Open navigation');
    await click('Dispatch');
    await page.locator('.language-switcher select').waitFor();
  };
  let tileRequests=0;
  await page.route('https://tile.openstreetmap.org/**',route=>{tileRequests++;return route.abort()});
  await page.goto(url+'&key='+driver);
  await dispatch();
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  for (const lang of ['bn','hi','en']){
    await page.locator('.language-switcher select').selectOption(lang);
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),'overflow '+lang);
  }
  await page.locator('.need-pin').waitFor();
  await page.getByText(/Show streets via/).waitFor();
  assert.equal(tileRequests,0);
  console.log('PASS 390px touch layout, three languages, service worker ready');
  if(process.env.LIVE_FIELD_CHECKS==='1'){
    await page.getByLabel(/City Shelter/).check();
    await page.locator('summary').filter({hasText:'OSRM'}).click();
    for(const [city,source,target] of [
      ['Delhi NCR','28.6139,77.209','28.6129,77.2295'],
      ['Kolkata','22.5726,88.3639','22.5448,88.3426'],
    ]){
      await page.getByLabel('City',{exact:true}).selectOption(city);
      await click('Check weather');
      const weather=page.getByRole('status').first();
      await weather.filter({hasText:/IST|No data/}).waitFor({timeout:12000});
      console.log(city,'weather',await weather.innerText());
      const inputs=page.locator('details input');
      await inputs.nth(0).fill(source);
      await inputs.nth(1).fill(target);
      await click('Road times');
      const result=page.locator('p[role=status]');
      await result.filter({hasText:/[a-z]/i}).waitFor({timeout:13000});
      console.log(city,'route',await result.innerText());
      if(!/°C.*mm.*IST/.test(await weather.innerText()) || !/OSRM.*minutes/.test(await result.innerText())) errors.push(city+' live services');
    }
  }
  await act('claim',{stockId,requestId,quantity:10,capacity:10,volunteer:'Test driver',pickupBy:new Date(Date.now()+600000).toISOString()},driver);
  await click('Refresh workspace');
  await page.getByText(/Pickup cutoff/).waitFor();
  const notifications=()=>page.evaluate(async()=> (await (await navigator.serviceWorker.ready).getNotifications()).length);
  assert.equal(await notifications(),0);
  await page.getByRole('button',{name:/Pickup alerts/}).click();
  await page.waitForFunction(async()=> (await (await navigator.serviceWorker.ready).getNotifications()).some(n=>n.title==='WarmRoute'),null,{timeout:3000});
  console.log('PASS service worker registered pickup reminder');
  await page.evaluate(async()=>{for (const n of await (await navigator.serviceWorker.ready).getNotifications())n.close()});
  const refreshed=page.waitForResponse(r=>r.url()===api+'/'+id);
  await click('Refresh workspace');
  await (await refreshed).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await notifications(),0);
  console.log('PASS unchanged pickup does not repeat the alert');
  const auth=await ctx.newCDPSession(page);
  await auth.send('WebAuthn.enable');
  await auth.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,
    isUserVerified:true,automaticPresenceSimulation:true
  }});
  await click('Share');
  const finish=()=>page.waitForResponse(r=>r.url().endsWith('/passkey') && r.request().postDataJSON().response!==undefined);
  const registered=finish();
  await click('Protect my role with a passkey');
  assert.equal((await registered).status(),200);
  await page.waitForEvent('load');
  await page.getByText('Delivery plan',{exact:true}).waitFor();
  const old=await fetch(api+'/'+id,{headers:{authorization:'Bearer '+driver}});
  assert.equal(old.status,403);
  console.log('PASS passkey enrollment and original invitation retirement');
  await page.evaluate(()=>sessionStorage.clear());
  await page.reload();
  const signedIn=finish();
  await click('Sign in with passkey');
  assert.equal((await signedIn).status(),200);
  await page.getByText('Delivery plan',{exact:true}).waitFor();
  await dispatch();
  await page.getByText(/Pickup cutoff/).waitFor();
  console.log('PASS fresh sign-in with virtual authenticator restores assigned pickup');
  assert.deepEqual(errors,[]);
}finally{
  await browser?.close();
  server.kill();
  await rm(dir,{recursive:true,force:true});
}
