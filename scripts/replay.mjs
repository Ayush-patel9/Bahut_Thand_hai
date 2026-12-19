// Create a fresh synthetic workspace on a running WarmRoute server.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const base = process.argv[2] || 'http://127.0.0.1:8787';
const local = ['localhost','127.0.0.1'].includes(new URL(base).hostname);
if (!local && !base.startsWith('https://')) throw Error('Use HTTPS for a remote drive.');
const post = async (path,body,key) => {
  const res=await fetch(new URL(path,base),{
    method:'POST', headers:{'content-type':'application/json',...(key && {authorization:'Bearer '+key})},
    body:JSON.stringify(body)
  });
  return {status:res.status,...await res.json()};
};
const {id,key,workspace}=await post('/api/workspaces',{mode:'empty'});
assert.ok(key);
let state=workspace;
const send=(token,type,fields)=>post('/api/workspaces/'+id+'/actions',
  {type,planVersion:state.version,id:randomUUID(),...fields},token);
async function act(token,type,fields){
  const result=await send(token,type,fields);
  assert.equal(result.status,200,result.error);
  state=result.workspace;
}
const future=n=>new Date(Date.now()+60000*n).toISOString();
const neededBy=future(180),pickupBy=future(30);
const routes=[];
for (const [area,quantity] of [['North',40],['East',20]]) {
  const stockId=randomUUID(),requestId=randomUUID(),shelter=randomUUID(),driver=randomUUID();
  const line={area,quantity,item:'Blankets'};
  await act(key,'add-stock',{...line,id:stockId,name:'Depot '+area,inspected:true});
  await act(key,'add-request',{...line,id:requestId,name:'Shelter '+area,priority:'Urgent',neededBy});
  await act(key,'invite',{inviteRole:'shelter',scope:requestId,key:shelter});
  await act(key,'invite',{inviteRole:'volunteer',key:driver});
  routes.push({shelter,driver,claim:{stockId,requestId,quantity,capacity:40,pickupBy}});
}
const [a,b]=routes;
const attempts=await Promise.all(Array.from({length:local?50:2},(_,i)=>
  send(routes[i%2].driver,'claim',{...a.claim,volunteer:'Driver '+(i%2)})));
const outcome=attempts.map(r=>r.status);
assert.equal(outcome.filter(s=>s===200).length,1);
assert.ok(outcome.every(s=>s===200 || s===409));
const win=outcome.indexOf(200);
state=attempts[win].workspace;
const first=state.pickups[0].id;
const driver=routes[win%2].driver,other=routes[1-win%2].driver;
await act(other,'claim',{...b.claim,volunteer:'Driver '+(1-win%2)});
const second=state.pickups[0].id;
await act(driver,'collect',{targetId:first});
await act(other,'collect',{targetId:second});
const secondCode=state.pickups.find(p=>p.id===second).handoff;
for(const [r,quantity] of [[a,15],[b,45]]) {
  await act(r.shelter,'edit-request',{targetId:r.claim.requestId,quantity,priority:'Urgent'});
}
const staticCovered=state.requests.reduce((n,r)=>n+Math.min(r.quantity,r.reserved),0);
await act(key,'revise-run',{targetId:first,sourceTotal:15,toRequestId:b.claim.requestId,confirmed:true});
const proposalId=state.pickups.find(p=>p.id===first).proposal.id;
await act(driver,'accept-plan',{targetId:first,proposalId});
for(const p of state.pickups){
  const dest=routes.find(r=>r.claim.requestId===p.requestId);
  await act(dest.shelter,'deliver',{targetId:p.id,received:p.quantity,handoff:p.id===second?secondCode:p.handoff});
}
const accepted=state.requests.reduce((n,r)=>n+r.deliveredOnTime,0);
assert.equal(accepted,60);
assert.equal(staticCovered,35);
assert.ok(state.stock.every(s=>s.available===0));
console.log(JSON.stringify({synthetic:true,storage:state.storage,outcome,staticCovered,accepted,
  receipts:state.pickups.map(p=>p.receipt),events:state.activity},null,2));
