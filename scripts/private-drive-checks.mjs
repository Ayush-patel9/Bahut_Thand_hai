// Isolated end-to-end test. All data and invitations are synthetic.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {startLocalDatabase} from './local-database.mjs';
import {createWorkspaceTable} from './create-table.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const shots=await mkdtemp(join(tmpdir(),'warmroute-private-'));
console.log(shots);
const db=await startLocalDatabase({memory:true});
let server,browser;
try{
  Object.assign(process.env,db.environment);
  await createWorkspaceTable();
  server=spawn(process.execPath,['server/http.mjs'],{env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']});
  const [line]=await once(server.stdout,'data');
  const base=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const create=await fetch(base+'/api/workspaces',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'empty'})});
  const {id,key}=await create.json();
  const api=base+'/api/workspaces/'+id;
  const read=async token=>(await (await fetch(api,{headers:{authorization:'Bearer '+token}})).json()).workspace;
  const act=async(type,fields)=>{
    const res=await fetch(api+'/actions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify({id:randomUUID(),type,...fields})});
    assert.ok(res.ok,type);
  };
  const roles=[key],future=new Date(Date.now()+3*3600000).toISOString();
  for(const [area,quantity] of [['North',40],['East',20]]){
    const row={area,quantity,item:'Blankets'};
    const requestId=randomUUID(),driver=randomUUID(),shelter=randomUUID();
    await act('add-stock',{...row,name:area+' Depot',inspected:true});
    await act('add-request',{...row,name:area+' Shelter',id:requestId,neededBy:future,priority:'Urgent'});
    await act('invite',{inviteRole:'volunteer',key:driver});
    await act('invite',{inviteRole:'shelter',scope:requestId,key:shelter});
    roles.push(driver,shelter);
  }
  browser=await chromium.launch({channel:'chrome'});
  const errors=[];
  const button=(p,name)=>p.getByRole('button',{name,exact:true});
  const click=(p,name)=>button(p,name).click();
  const shot=async(p,name)=>{
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:join(shots,name+'.png'),animations:'disabled'});
    assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth),name);
    console.log('PASS',name);
  };
  const [coord,v1,north,v2,east]=await Promise.all(roles.map(async token=>{
    const p=await browser.newPage({viewport:{width:1360,height:850}});
    p.setDefaultTimeout(5500);
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(base+'/#workspace='+id+'&key='+token);
    await p.getByText('Delivery plan',{exact:true}).waitFor();
    return p;
  }));
  const refresh=async p=>{
    const result=p.waitForResponse(r=>r.url()===api);
    await click(p,'Refresh workspace');
    await (await result).finished();
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  const done=async p=>p.locator('dialog').waitFor({state:'hidden'});
  const write=async(p,name)=>{
    const result=p.waitForResponse(r=>r.url()===api+'/actions');
    await click(p,name);
    const response=await result;
    if(!response.ok())throw Error(name+' '+(await response.json()).error);
    await done(p);
  };
  await shot(coord,'overview');
  const claim=async(p,count,site,alias)=>{
    await click(p,'Claim '+count+' blankets for '+site+' Shelter');
    await p.getByLabel('Volunteer name').fill(alias);
    await p.getByLabel('Pick up by').fill(new Date(Date.now()+1800000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16));
  };
  await Promise.all([claim(v1,40,'North','Riya'),claim(v2,40,'North','Dev')]);
  await shot(v1,'claim');
  const statuses=await Promise.all([v1,v2].map(async p=>{
    const res=p.waitForResponse(r=>r.url()===api+'/actions');
    await click(p,'Confirm claim');
    return (await res).status();
  }));
  assert.deepEqual([...statuses].sort(),[200,409]);
  const [first,other]=statuses[0]===200?[v1,v2]:[v2,v1];
  await other.getByText('Another pickup is available',{exact:true}).waitFor();
  await shot(other,'conflict');
  await other.keyboard.press('Escape');
  await refresh(other);
  await claim(other,20,'East',other===v2?'Dev':'Riya');
  await write(other,'Confirm claim');
  for(const p of [first,other]){
    await refresh(p);
    await click(p,'Passbook');
    await p.getByText('The whole drive adds up. Only your lines are shown.').waitFor();
    assert.equal(await p.locator('table.pb .left').count(), 0, 'a scoped book has no shelf total');
    await click(p,'Pickups');
    await write(p,'Mark collected');
  }
  for(const [p,count] of [[north,15],[east,45]]){
    await refresh(p);
    await click(p,'Shelter requests');
    await p.getByRole('button',{name:/^Edit blankets/}).click();
    await p.locator('dialog input[name=quantity]').fill(String(count));
    if(p===north)await shot(p,'edit');
    await write(p,'Save changes');
  }
  await refresh(coord);
  await click(coord,'Pickups');
  await shot(coord,'surplus');
  await click(coord,'Change delivery');
  await coord.getByLabel(/East Shelter/).check();
  await coord.getByRole('checkbox').check();
  await shot(coord,'proposal');
  await write(coord,'Request approval');
  await refresh(first);
  await button(first,'Accept route').waitFor();
  await shot(first,'approve');
  await click(first,'Accept route');
  await first.getByText('Delivery changed',{exact:true}).waitFor();
  await shot(first,'split');
  await click(first,'View pickups');
  for(const [driver,receiver,count] of [[first,north,15],[first,east,25],[other,east,20]]){
    const row=p=>p.locator('li').filter({hasText:count+' blankets'}).first();
    await row(driver).getByText('Show handoff QR').click();
    const qr=row(driver).getByAltText('Delivery verification QR');
    await qr.waitFor();
    await qr.evaluate(img => img.decode());
    assert.ok(await qr.evaluate(img => img.naturalWidth === img.clientWidth), 'QR modules render at native size');
    const png=await qr.screenshot();
    if(count===15)await shot(driver,'qr');
    await refresh(receiver);
    await click(receiver,'Pickups');
    await click(row(receiver),'Confirm receipt');
    await receiver.locator('dialog input[type=file]').setInputFiles({name:'code.png',mimeType:'image/png',buffer:png});
    await receiver.getByText(/Code read/).waitFor();
    await receiver.locator('dialog input[type=number]').fill(String(count));
    await receiver.getByLabel(/I checked the handoff/).check();
    if(count===15)await shot(receiver,'receipt');
    if(count===15){
      await receiver.context().setOffline(true);
      await click(receiver,'Save delivery');
      await button(receiver,'Check and retry').waitFor();
      await receiver.reload();
      await button(receiver,'Retry receipt').waitFor();
      await receiver.context().setOffline(false);
      await write(receiver,'Retry receipt');
      console.log('PASS offline receipt persisted across reload and reconciled online');
    }else await write(receiver,'Save delivery');
  }
  const result=await read(key);
  assert.ok(result.pickups.every(p=>p.receipt.verified && !p.handoff));
  assert.deepEqual(result.requests.map(r=>r.delivered).sort((a,b)=>a-b),[15,45]);
  await refresh(coord);
  await click(coord,'Overview');
  await coord.getByText('Tonight Gap',{exact:true}).scrollIntoViewIfNeeded();
  await shot(coord,'final');
  await click(coord,'Dispatch');
  await coord.getByLabel('City').selectOption('Kolkata');
  await coord.locator('.language-switcher select').selectOption('bn');
  await shot(coord,'dispatch');
  await coord.locator('.language-switcher select').selectOption('hi');
  await shot(coord,'hindi');
  await coord.locator('.language-switcher select').selectOption('en');
  await coord.getByLabel('City').selectOption('Delhi NCR');
  await coord.getByLabel('Pledged count').fill('3');
  await write(coord,'Log pledge');
  assert.ok((await read(key)).stock.every(s=>s.available===0));
  await coord.getByLabel('Accepted quantity').fill('2');
  await coord.getByLabel('Inspected').check();
  await write(coord,'Receive stock');
  const stock=(await read(key)).stock;
  assert.equal(stock.reduce((n,s)=>n+s.available,0),2);
  console.log('PASS pledge of three added only two inspected items');
  assert.deepEqual(errors,[]);
  console.log('PASS five independent sessions, 60 of 60 received, three separate QR handoffs');
} finally{
  await browser?.close();
  server?.kill();
  await db.stop();
}
