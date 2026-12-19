import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {api} from './api.mjs';
import {applyCommand,initialWorkspace,workspaceView} from './domain.mjs';

const future=m=>new Date(Date.now()+m*60000).toISOString();
async function drive() {
  let state;
  const store={
    mode:'test',
    get:async(id)=>/^(loc|note):/.test(id)?undefined:structuredClone(state),
    remove:async()=>{},
    put:async(id,data,v)=>{
      if(id.startsWith('note:'))return true;
      if(state?.version!==v)return false;
      state=structuredClone(data);
      return true;
    }
  };
  const call=async(path,body,key)=>{
    const response=await api({method:body?'POST':'GET',path,body:JSON.stringify(body),authorization:'Bearer '+key},store);
    return {status:response.statusCode,...JSON.parse(response.body)};
  };
  const {id,key}=await call('/api/workspaces',{mode:'empty'});
  const path='/api/workspaces/'+id;
  const read=(token=key)=>call(path,null,token);
  const act=async(token,type,fields={},expected=200)=>{
    const result=await call(path+'/actions',{id:randomUUID(),type,planVersion:state.version,...fields},token);
    assert.equal(result.status,expected,type+' '+JSON.stringify(result.error));
    return result.workspace;
  };
  const invite=async(role,scope)=>{
    const token=randomUUID();
    await act(key,'invite',{key:token,inviteRole:role,scope});
    return token;
  };
  const deadline=future(180);
  const setup=async(name,quantity)=>{
    const stockId=randomUUID(),requestId=randomUUID();
    const row={name,quantity,area:name,item:'Blankets'};
    await act(key,'add-stock',{...row,id:stockId,inspected:true});
    await act(key,'add-request',{...row,id:requestId,priority:'High',neededBy:deadline});
    return {stockId,requestId,quantity,capacity:quantity,pickupBy:future(30),volunteer:name};
  };
  const A=await setup('North',40),B=await setup('East',20);
  const a=await invite('shelter',A.requestId),b=await invite('shelter',B.requestId);
  const v=await invite('volunteer'),w=await invite('volunteer');
  return {key,act,read,A,B,a,b,v,w,state:()=>state};
}

test('60 blankets: 50 claim attempts, two edits, driver approval, three scoped receipts',async()=>{
  const {key,act,read,A,B,a,b,v,w}=await drive();
  assert.equal((await read('unknown')).status,403);
  assert.equal((await read(v)).workspace.access,undefined);
  const targetId=randomUUID();
  await Promise.all(Array.from({length:50},(_,i)=>act(i?w:v,'claim',{...A,id:i?randomUUID():targetId},i?409:200)));
  const old=await act(w,'claim',B);
  const second=old.pickups[0].id;
  await act(w,'collect',{targetId},403);
  await act(v,'collect',{targetId});
  await act(w,'collect',{targetId:second});
  await act(b,'edit-request',{targetId:A.requestId,quantity:15,priority:'High'},403);
  const changed=await act(a,'edit-request',{targetId:A.requestId,quantity:15,priority:'High'});
  assert.equal(changed.pickups.find(p=>p.id===targetId).surplus,25);
  assert.equal(changed.stock.reduce((n,r)=>n+r.available,0),0);
  await act(b,'edit-request',{targetId:B.requestId,quantity:45,priority:'High'});
  const proposed=await act(key,'revise-run',{targetId,sourceTotal:15,toRequestId:B.requestId,confirmed:true});
  const proposalId=proposed.pickups.find(p=>p.id===targetId).proposal.id;
  await act(w,'accept-plan',{targetId,proposalId},403);
  const rerouted=await act(v,'accept-plan',{targetId,proposalId});
  assert.deepEqual(rerouted.pickups.map(p=>p.quantity).sort((x,y)=>x-y),[15,20,25]);
  assert.equal(rerouted.requests.every(r=>r.gap===0 && r.delivered===0),true);
  for(const p of rerouted.pickups){
    const token=p.requestId===A.requestId?a:b;
    const driverView=(await read(p.id===second?w:v)).workspace;
    const handoff=driverView.pickups.find(row=>row.id===p.id).handoff;
    assert.ok(handoff);
    assert.ok(!(await read(token)).workspace.pickups.some(row=>row.handoff));
    const fields={targetId:p.id,received:p.quantity,id:randomUUID(),handoff};
    await act(token,'deliver',{...fields,handoff:'wrong'},403);
    await act(v,'deliver',fields,403);
    await act(token===a?b:a,'deliver',fields,403);
    await act(token,'deliver',fields);
    await act(token,'deliver',fields);
  }
  const {workspace}=await read();
  assert.ok(workspace.pickups.every(p=>p.receipt.verified));
  assert.deepEqual(workspace.requests.map(r=>r.deliveredOnTime).sort((x,y)=>x-y),[15,45]);
  assert.equal(workspace.stock.reduce((n,s)=>n+s.available,0),0);
});
test('resize before collection, stale collect rejected, expiry releases once',async()=>{
  const {A,act,read,a,v,state}=await drive();
  await act(v,'claim',{...A,capacity:20},400);
  const claimed=await act(v,'claim',A);
  const targetId=claimed.pickups[0].id;
  const updated=await act(a,'edit-request',{targetId:A.requestId,quantity:15,priority:'High'});
  assert.equal(updated.pickups[0].quantity,15);
  assert.equal(updated.stock.find(s=>s.id===A.stockId).available,25);
  await act(v,'collect',{targetId,planVersion:claimed.version},409);
  state().pickups[0].expiresAt=future(-1);
  await act(v,'collect',{targetId},409);
  await Promise.all([read(),read()]);
  assert.equal(state().activity.filter(e=>e.kind==='expire').length,1);
  assert.equal((await read()).workspace.stock.find(s=>s.id===A.stockId).available,40);
});
test('no feasible stop, stale approval, driver declines, explicit return',async()=>{
  const {key,A,act,a,v,w,B,b}=await drive();
  const targetId=randomUUID();
  await act(v,'claim',{...A,id:targetId});
  await act(v,'collect',{targetId});
  await act(a,'edit-request',{targetId:A.requestId,quantity:0,priority:'High'});
  const propose=async()=> (await act(key,'revise-run',{targetId,sourceTotal:0,toRequestId:null,confirmed:true})).pickups.find(p=>p.id===targetId).proposal.id;
  const proposalId=await propose();
  await act(b,'edit-request',{targetId:B.requestId,quantity:10,priority:'High'});
  await act(v,'accept-plan',{targetId,proposalId},409);
  await act(v,'decline-plan',{targetId,proposalId});
  const result=await act(v,'accept-plan',{targetId,proposalId:await propose()});
  const leg=result.pickups[0];
  assert.equal(leg.status,'return_due');
  const returned=await act(key,'return-items',{targetId:leg.id,totalReturned:40});
  assert.equal(returned.stock.find(s=>s.id===A.stockId).available,40);
});
test('size, inspection, age and estimated deadline are hard filters',()=>{
  const now=future(0);
  let s=initialWorkspace('empty',now);
  const item='Jackets',area='North',name='Site',quantity=12;
  for(const [size,inspected] of [['Adult M',false],['Child M',true],['Adult M',true]])
    s=applyCommand(s,{type:'add-stock',id:randomUUID(),name,area,item,quantity,size,inspected},now);
  s=applyCommand(s,{type:'add-request',id:randomUUID(),name,area,item,quantity,size:'Adult M',priority:'High',neededBy:future(100)},now);
  const view=at=>workspaceView(s,'test',at);
  assert.deepEqual(view(now).matches.map(m=>m.stockId),[s.stock[0].id]);
  assert.equal(view(future(90)).matches.length,0);
  assert.equal(view(future(1500)).requests[0].gap,null);
  assert.equal(view(future(1500)).requests[0].stale,true);
});

test('same feasible trips: priority vs nearest-first with scarce supply',()=>{
  const now=future(0);
  const s=initialWorkspace('empty',now);
  const common={quantity:10,item:'Blankets'};
  s.stock=[{...common,id:'site',name:'Collection',area:'North',inspected:true}];
  const need={...common,neededBy:future(120),createdAt:now,verifiedAt:now};
  s.requests=[{...need,id:'near',name:'Near',area:'North',priority:'Normal'},
    {...need,id:'far',name:'Far',area:'East',priority:'Urgent'}];
  const nearest=s.requests.find(r=>r.area===s.stock[0].area);
  const plan=workspaceView(s,'test',now).matches;
  assert.equal(nearest.id,'near');
  assert.deepEqual(plan.map(m=>[m.requestId,m.quantity]),[['far',10]]);
});

test('seeded demo exercises the same collection and split forms',()=>{
  const now=future(0);
  let s=initialWorkspace('replay',now);
  const apply=(type,fields)=>{s=applyCommand(s,{id:randomUUID(),type,planVersion:s.version,...fields},now,[randomUUID(),randomUUID()])};
  for(const match of workspaceView(s,'test',now).matches){
    apply('claim',{...match,volunteer:'Demo',pickupBy:future(20)});
    apply('collect',{targetId:s.pickups[0].id});
  }
  for(const [area,quantity] of [['North',15],['East',45]])
    apply('edit-request',{targetId:'need-'+area,quantity,priority:'Urgent'});
  const parent=workspaceView(s,'test',now).pickups.find(p=>p.surplus===25);
  apply('revise-run',{targetId:parent.id,sourceTotal:15,toRequestId:'need-East',confirmed:true});
  assert.equal(s.pickups.length,3);
  for(const leg of s.pickups)apply('deliver',{targetId:leg.id,received:leg.quantity});
  assert.ok(workspaceView(s,'test',now).requests.every(r=>r.delivered===r.quantity));
});
