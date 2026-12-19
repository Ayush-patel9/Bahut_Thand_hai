import { draft, nextTask, previewStock, totals } from '../src/tasks.mjs';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { api } from './api.mjs';
import { splitLoad, applyCommand, initialWorkspace, workspaceView } from './domain.mjs';
import { makeStore } from './store.mjs';
import { createWorkspaceTable } from '../scripts/create-table.mjs';
import { startLocalDatabase } from '../scripts/local-database.mjs';

if (process.env.WARMROUTE_TABLE && !process.env.DYNAMODB_ENDPOINT) {
  throw new Error('Use a local DynamoDB endpoint for integration tests.');
}
const directory = await mkdtemp(join(tmpdir(), 'warmroute-test-'));
process.env.WARMROUTE_DATA_DIR = directory;
let database;
if (!process.env.WARMROUTE_TABLE && process.env.WARMROUTE_STORAGE !== 'file') {
  database = await startLocalDatabase({ memory: true });
  Object.assign(process.env, database.environment);
}
after(async () => {
  await database?.stop();
  await rm(directory, { recursive: true, force: true });
});
if (database) await createWorkspaceTable();
const store = makeStore();

function command(type, fields) {
  return { id: randomUUID(), type, ...fields };
}

async function newDemo() {
  const result = await api({ method: 'POST', path: '/api/workspaces', body: '{"mode":"demo"}' }, store);
  assert.equal(result.statusCode, 201);
  return JSON.parse(result.body);
}

function action(id, change, adapter = store) {
  return api({ method: 'POST', path: `/api/workspaces/${id}/actions`, body: JSON.stringify(change) }, adapter);
}

test('planner allocates urgent needs first without promising overlapping stock', () => {
  const now = new Date().toISOString();
  let workspace = initialWorkspace('empty', now);
  workspace = applyCommand(workspace, command('add-stock', { name: 'Campus', area: 'Civil Lines', item: 'Blankets', quantity: 20 }), now);
  workspace = applyCommand(workspace, command('add-request', { name: 'Later', area: 'Civil Lines', item: 'Blankets', quantity: 20, priority: 'Normal' }), now);
  workspace = applyCommand(workspace, command('add-request', { name: 'Tonight', area: 'Civil Lines', item: 'Blankets', quantity: 16, priority: 'Urgent' }), now);
  const view = workspaceView(workspace, 'test');
  assert.deepEqual(view.matches.map((match) => [
    view.requests.find((entry) => entry.id === match.requestId).name, match.quantity, match.sameArea,
  ]), [['Tonight', 16, true], ['Later', 4, true]]);
});

function simultaneousReads() {
  let arrived = 0;
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  return {
    ...store,
    async get(workspaceId) {
      const value = await store.get(workspaceId);
      arrived += 1;
      if (arrived === 2) unblock();
      if (arrived <= 2) await gate;
      return value;
    },
  };
}

test('the earliest deadline comes first and a split survives a claim and delivery', () => {
  const now = '2026-01-01T15:00:00.000Z';
  const earliest = '2026-01-01T17:00:00.000Z';
  const later = '2026-01-01T18:00:00.000Z';
  const pickupBy = '2026-01-01T16:00:00.000Z';
  const item = 'Blankets';
  const stock = command('add-stock', { name: 'Campus', area: 'North', item, quantity: 30 });
  const secondStock = command('add-stock', { name: 'Club', area: 'South', item, quantity: 1 });
  const request = (name, area, neededBy) => command('add-request', { name, area, item, quantity: 20, priority: 'Urgent', neededBy });
  const lateRequest = request('Late', 'North', later);
  const first = request('First', 'North', earliest);
  const second = request('Second', 'South', earliest);
  let workspace = [stock, secondStock, lateRequest, first, second].reduce((state, action) =>
    applyCommand(state, action, now), initialWorkspace('empty', now));
  const totals = (at = now) => workspaceView(workspace, 'test', at).requests.map((row) => [row.name, row.planned + row.delivered + row.reserved]);
  const view = workspaceView(workspace, 'test', now);
  const fairTotals = totals();
  assert.deepEqual(fairTotals.map(([, count]) => count).sort((a, b) => a - b), [0, 15, 16]);
  assert.deepEqual(view.matches.find((match) => match.stockId === secondStock.id), {
    stockId: secondStock.id, requestId: second.id, quantity: 1, sameArea: true,
  });
  const { stockId, requestId, quantity } = view.matches[0];
  const claim = command('claim', { stockId, requestId, quantity, volunteer: 'Sam', pickupBy, planVersion: view.version });
  assert.throws(() => applyCommand(workspace, { ...claim, quantity: quantity + 1 }, now), { status: 409 });
  workspace = applyCommand(workspace, claim, now);
  assert.deepEqual(totals(), fairTotals);
  assert.throws(() => applyCommand(workspace, { ...claim, id: randomUUID() }, now), { status: 409 });
  workspace = applyCommand(workspace, command('collect', { targetId: claim.id }), pickupBy);
  workspace = applyCommand(workspace, command('deliver', { targetId: claim.id }), pickupBy);
  assert.deepEqual(totals(pickupBy), fairTotals);
  assert.equal(workspaceView(workspace, 'test', earliest).requests.find((row) => row.id === requestId).deliveredOnTime, quantity);
});

test('pickup times are validated and a cutoff only flags an uncollected pickup', () => {
  const now = '2026-01-01T15:00:00.000Z';
  const initial = initialWorkspace('demo', now);
  const request = initial.requests.find((entry) => entry.id === 'n2');
  const cutoff = '2026-01-01T16:00:00.000Z';
  const change = command('claim', { stockId: 's2', requestId: request.id, quantity: 1, volunteer: 'Sam', pickupBy: cutoff });
  for (const invalid of [null, now, request.neededBy, '2026-02-30T16:00:00.000Z']) {
    assert.throws(() => applyCommand(initial, { ...change, pickupBy: invalid }, now), { status: 400 });
  }
  const workspace = applyCommand(initial, change, now);
  const pickup = (state, at) => workspaceView(state, 'test', at).pickups.find((entry) => entry.id === change.id);
  assert.equal(pickup(workspace, now).missed, false);
  assert.equal(pickup(workspace, cutoff).missed, true);
  assert.throws(() => applyCommand(workspace, command('reopen', { targetId: change.id }), now), { status: 409 });
  const collected = applyCommand(workspace, command('collect', { targetId: change.id }), cutoff);
  assert.equal(pickup(collected, cutoff).missed, false);
  assert.throws(() => applyCommand(collected, command('reopen', { targetId: change.id }), cutoff), { status: 409 });
  const late = '2026-01-01T18:00:00.000Z';
  const deliveredLate = applyCommand(collected, command('deliver', { targetId: change.id }), late);
  const lateView = workspaceView(deliveredLate, 'test', late).requests.find((entry) => entry.id === request.id);
  assert.equal(lateView.delivered, 13);
  assert.equal(lateView.deliveredOnTime, 12);
  assert.equal(lateView.overdue, true);

  const reopened = applyCommand(workspace, command('reopen', { targetId: change.id }), cutoff);
  const released = applyCommand(reopened, command('free-items', { targetId: change.id }), cutoff);
  const available = (state) => workspaceView(state, 'test', cutoff).stock.find((entry) => entry.id === 's2').available;
  assert.equal(available(reopened), available(workspace));
  assert.equal(available(released), available(workspace) + 1);
  const updated = applyCommand(workspace, command('edit-request', { targetId: request.id, priority: 'High', quantity: 35, neededBy: null }), now);
  assert.equal(updated.requests.find((entry) => entry.id === request.id).neededBy, null);
});

test(`parallel claims from the same snapshot persist exactly one reservation · ${store.mode}`, async () => {
  const { id } = await newDemo();
  const staleReads = simultaneousReads();
  const base = { stockId: 's1', requestId: 'n1', quantity: 36 };
  const attempts = [
    command('claim', { ...base, volunteer: 'Asha' }),
    command('claim', { ...base, volunteer: 'Meera' }),
  ];
  const results = await Promise.all(attempts.map((attempt) => action(id, attempt, staleReads)));
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  const winner = attempts[results.findIndex((result) => result.statusCode === 200)];
  const replay = await action(id, winner);
  assert.equal(replay.statusCode, 200);
  const state = JSON.parse(replay.body).workspace;
  assert.equal(state.pickups.length, 5);
  assert.equal(state.version, 2);
  assert.equal(state.requests.find((entry) => entry.id === 'n1').remaining, 0);
  assert.equal(state.stock.find((entry) => entry.id === 's1').available, 24);
});

test(`reopening holds the items and only one backup can take the pickup · ${store.mode}`, async () => {
  const { id, workspace } = await newDemo();
  const request = (state) => state.requests.find((entry) => entry.id === 'n2');
  const stock = (state) => state.stock.find((entry) => entry.id === 's2');
  const reopened = await action(id, command('reopen', { targetId: 'p4' }));
  assert.equal(reopened.statusCode, 200);
  const open = JSON.parse(reopened.body).workspace;
  assert.equal(open.pickups.find((entry) => entry.id === 'p4').status, 'open');
  assert.equal(stock(open).available, stock(workspace).available);
  assert.equal(request(open).remaining, request(workspace).remaining);
  assert.equal(request(open).needsVolunteer, 8);

  const pickupBy = new Date(Date.parse(request(open).neededBy) - 30 * 60_000).toISOString();
  const attempts = ['Asha', 'Meera'].map((volunteer) => command('claim-reopened', { targetId: 'p4', volunteer, pickupBy }));
  const staleReads = simultaneousReads();
  const results = await Promise.all(attempts.map((attempt) => action(id, attempt, staleReads)));
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  const winner = attempts[results.findIndex((result) => result.statusCode === 200)];
  const retry = await action(id, winner);
  assert.equal(retry.statusCode, 200);
  const state = JSON.parse(retry.body).workspace;
  assert.equal(state.pickups.filter((entry) => entry.id === winner.id).length, 1);
  assert.equal(state.pickups.find((entry) => entry.id === winner.id).quantity, 8);
  assert.equal(stock(state).available, stock(workspace).available);
  assert.equal(request(state).needsVolunteer, 0);
  assert.equal((await action(id, command('collect', { targetId: 'p4' }))).statusCode, 409);
  assert.equal((await action(id, command('collect', { targetId: winner.id }))).statusCode, 200);
  const delivered = await action(id, command('deliver', { targetId: winner.id }));
  assert.equal(delivered.statusCode, 200);
  assert.equal(request(JSON.parse(delivered.body).workspace).deliveredOnTime, 20);
});

test('collect, deliver and release preserve demand and inventory totals', async () => {
  const { id, workspace } = await newDemo();
  const belowReserved = await action(id, command('edit-request', { targetId: 'n2', quantity: 19, priority: 'Urgent' }));
  assert.equal(belowReserved.statusCode, 409);

  for (const [type, targetId] of [['release', 'p4'], ['deliver', 'p3']]) {
    assert.equal((await action(id, command(type, { targetId }))).statusCode, 200);
  }
  const neededBy = workspace.requests.find((entry) => entry.id === 'n2').neededBy;
  const pickupBy = new Date(Date.parse(neededBy) - 30 * 60_000).toISOString();
  const claim = command('claim', { stockId: 's2', requestId: 'n2', quantity: 20, volunteer: 'Sam', pickupBy });
  assert.equal((await action(id, claim)).statusCode, 200);
  assert.equal((await action(id, command('deliver', { targetId: claim.id }))).statusCode, 409);
  assert.equal((await action(id, command('collect', { targetId: claim.id }))).statusCode, 200);

  const delivered = await action(id, command('deliver', { targetId: claim.id }));
  assert.equal(delivered.statusCode, 200);
  const state = JSON.parse(delivered.body).workspace;
  assert.deepEqual(state.requests.find((entry) => entry.id === 'n2').delivered, 32);
  assert.deepEqual(state.requests.find((entry) => entry.id === 'n2').remaining, 3);
  assert.deepEqual(state.stock.find((entry) => entry.id === 's2').available, 12);
  assert.equal(state.activity[0].kind, 'deliver');
});

test(`a short delivery reopens demand and returns restore stock only once · ${store.mode}`, async () => {
  const { id, workspace } = await newDemo();
  const jacketStock = (state) => state.stock.find((entry) => entry.id === 's2');
  const jacketRequest = (state) => state.requests.find((entry) => entry.id === 'n2');
  const pickup = (state) => state.pickups.find((entry) => entry.id === 'p4');
  assert.equal((await action(id, command('collect', { targetId: 'p4' }))).statusCode, 200);
  assert.equal((await action(id, command('deliver', { targetId: 'p4', received: 9 }))).statusCode, 400);

  const reports = [5, 6].map((received) => command('deliver', { targetId: 'p4', received }));
  const staleReports = simultaneousReads();
  const results = await Promise.all(reports.map((report) => action(id, report, staleReports)));
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  const accepted = results.find((result) => result.statusCode === 200);
  const recorded = JSON.parse(accepted.body).workspace;
  const received = pickup(recorded).received;
  const missing = 8 - received;
  assert.equal(pickup(recorded).unaccounted, missing);
  assert.equal(jacketRequest(recorded).remaining, jacketRequest(workspace).remaining + missing);
  assert.equal(jacketRequest(recorded).deliveredOnTime, jacketRequest(workspace).deliveredOnTime + received);
  assert.equal(jacketStock(recorded).available, jacketStock(workspace).available);
  assert.equal(recorded.matches.filter((match) => match.requestId === 'n2').reduce((total, match) => total + match.quantity, 0),
    jacketRequest(recorded).remaining);
  const recordedAgain = await action(id, command('deliver', { targetId: 'p4', received }));
  assert.equal(JSON.parse(recordedAgain.body).workspace.version, recorded.version);

  assert.equal((await action(id, command('return-items', { targetId: 'p4', totalReturned: missing + 1 }))).statusCode, 409);
  const staleReturns = simultaneousReads();
  const returns = await Promise.all([1, 1].map((totalReturned) => action(id, command('return-items', { targetId: 'p4', totalReturned }), staleReturns)));
  assert.deepEqual(returns.map((result) => result.statusCode), [200, 200]);
  for (const result of returns) {
    const state = JSON.parse(result.body).workspace;
    assert.equal(state.version, recorded.version + 1);
    assert.equal(jacketStock(state).available, jacketStock(workspace).available + 1);
    assert.equal(pickup(state).unaccounted, missing - 1);
  }
  const finalReturn = await action(id, command('return-items', { targetId: 'p4', totalReturned: missing }));
  const final = JSON.parse(finalReturn.body).workspace;
  assert.equal(pickup(final).unaccounted, 0);
  assert.equal(jacketStock(final).available, jacketStock(workspace).available + missing);
  assert.equal(pickup(final).updatedAt, pickup(recorded).updatedAt);
  assert.equal(jacketRequest(final).remaining, jacketRequest(recorded).remaining);
  assert.equal((await action(id, command('return-items', { targetId: 'p4', totalReturned: 1 }))).statusCode, 409);
});

test('a shelter that received nothing still needs the whole pickup', () => {
  const now = '2026-01-01T15:00:00.000Z';
  const demo = initialWorkspace('demo', now);
  const recorded = applyCommand(demo, command('deliver', { targetId: 'p3', received: 0 }), now);
  const view = workspaceView(recorded, 'test', now);
  const request = view.requests.find((entry) => entry.id === 'n3');
  assert.equal(request.delivered, 0);
  assert.equal(request.reserved, 0);
  assert.equal(request.remaining, request.quantity);
  assert.equal(view.pickups.find((entry) => entry.id === 'p3').unaccounted, 12);
  assert.equal(view.stock.find((entry) => entry.id === 's3').available, 24);
});


test('split production arithmetic agrees with the bounded reference', () => {
  for (let q = 1; q <= 20; q++) {
    for (let d = 0; d <= 4; d++) {
      for (let other = 0; other <= 4; other++) {
        for (let t = 0; t <= d + other + q + 1; t++) {
          for (let room = 0; room <= 20; room++) {
            const keep = t - d - other;
            const send = Math.min(room, q - keep);
            assert.deepEqual(splitLoad(q, d, q + other, t, room),
              keep < 0 || keep >= q ? null : {keep, send, back:q - keep - send});
          }
        }
      }
    }
  }
});

async function sweaterRun() {
  const {id} = await newDemo();
  const pickupBy = new Date(Date.now() + 1800000).toISOString();
  const claim = command('claim', {stockId:'s4',requestId:'n4',quantity:14, volunteer:'Riya', pickupBy});
  await action(id, claim);
  await action(id, command('claim',{...claim,id:randomUUID(),requestId:'n5',quantity:10,volunteer:'Dev'}));
  await action(id, command('collect',{targetId:claim.id}));
  const revise = command('revise-run',{targetId:claim.id,sourceTotal:6,toRequestId:'n5',confirmed:true,planVersion:4});
  return {id,revise};
}

for (const rival of ['deliver','revise-run']) {
  test('revision competes atomically with ' + rival,async()=>{
    const {id,revise}=await sweaterRun();
    const adapter=simultaneousReads();
    const other=rival==='deliver'?command('deliver',{targetId:revise.targetId}):{...revise,id:randomUUID()};
    const results=await Promise.all([revise,other].map(c=>action(id,c,adapter)));
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
    assert.equal((await store.get(id)).version,5);
  });
}


test('supply tasks separate recovery and donations and preview uses a detached snapshot',async()=>{
 const {id,workspace}=await newDemo();
 const before=await store.get(id);
 assert.deepEqual(totals(workspace,'Jackets'),{gap:0,ready:15,help:8,pending:0});
 assert.equal(draft(workspace,'Jackets'),'');
 assert.deepEqual(totals(workspace,'Sweaters'),{gap:24,ready:24,help:0,pending:0});
 for(const invalid of [0,1.2,'1',-1,976])assert.equal(previewStock(workspace,'s4',invalid),null);
 assert.equal(previewStock(workspace,'missing',2),null);
 const after=previewStock(workspace,'s4',12);
 assert.equal(after.version,workspace.version);
 assert.equal(after.checkedAt,workspace.checkedAt);
 assert.deepEqual(after.requests.filter(r=>r.item==='Sweaters').map(r=>r.planned),[21,15]);
 assert.equal(totals(after,'Sweaters').gap,12);
 assert.equal(workspace.stock.find(s=>s.id==='s4').quantity,24);
 assert.deepEqual(await store.get(id),before);
 assert.doesNotMatch(draft(workspace,'Sweaters'),/workspace|Aarav|Saket|Seva/);
});


test('next task prefers open takeovers and excludes the original match',()=>{
 const view=workspaceView(initialWorkspace('demo'),'test');
 const failed={match:{source:view.stock[3],request:view.requests.find(r=>r.id==='n4')}};
 assert.equal(nextTask(view,failed).match.requestId,'n5');
 const pickup={...view.pickups[0],stockId:'s4',requestId:'n5',status:'open'};
 assert.equal(nextTask({...view,pickups:[pickup]},failed).pickup,pickup);
 assert.equal(nextTask({...view,matches:[]},failed),null);
});

test('invalid revisions and stale clients preserve the saved snapshot',async()=>{
 const {id,revise}=await sweaterRun();
 const before=await store.get(id);
 for(const fields of [{sourceTotal:-1},{sourceTotal:1000},{sourceTotal:'6'},{sourceTotal:4.5},{confirmed:1},{planVersion:undefined},{toRequestId:undefined},{send:3}]){
   assert.equal((await action(id,{...revise,...fields})).statusCode,400);
 }
 for(const fields of [{sourceTotal:14},{planVersion:1},{targetId:'p4'},{toRequestId:'n4'},{toRequestId:'n2'}]){
   assert.equal((await action(id,{...revise,...fields})).statusCode,409);
 }
 assert.deepEqual(await store.get(id),before);
 const state=JSON.parse((await action(id,revise)).body).workspace;
 assert.equal(state.version,5);
 assert.equal(state.activity[0].kind,'revise-run');
 assert.equal(draft(state,'Sweaters').startsWith('Our drive still needs 2 sweaters.'),true);
 for(const planVersion of [undefined,4]){
   const edit=command('edit-request',{targetId:'n4',priority:'High',quantity:28,planVersion});
   assert.equal((await action(id,edit)).statusCode,409);
 }
 for(const received of [undefined,3]){
   assert.equal((await action(id,command('deliver',{targetId:revise.targetId,received}))).statusCode,409);
 }
 const saved=await store.get(id);
 const at=saved.updatedAt;
 saved.applied=[];
 for(const type of ['add-stock','add-request','claim','claim-reopened']){
   assert.throws(()=>applyCommand(saved,{type,id:revise.targetId},at),{status:409});
 }
 assert.throws(()=>applyCommand(saved,{...revise,targetId:revise.id,id:randomUUID(),planVersion:5},at),{status:409});
 assert.equal((await store.get(id)).version,5);
});

test('revision capacity, collisions, alternate identity and full redirect',async()=>{
 const {id,revise}=await sweaterRun();
 const w=await store.get(id);
 const at=w.updatedAt;
 const run=(c=revise,ids=[randomUUID(),randomUUID()])=>applyCommand(w,c,at,ids);
 const alternate=w.requests.find(r=>r.id==='n5');
 alternate.quantity=24;
 const all=run({...revise,sourceTotal:0});
 assert.deepEqual(all.pickups.filter(p=>p.revision).map(p=>p.revision.leg),['send']);
 assert.throws(()=>run(revise,[revise.targetId]),{status:409});
 alternate.quantity=10;
 assert.throws(()=>run(),{status:409});
 alternate.quantity=13;
 const duplicate=structuredClone(w);
 Object.assign(duplicate.requests.find(r=>r.id==='n5'),{name:' SEVA COMMUNITY home',area:' saket '});
 assert.throws(()=>applyCommand(duplicate,revise,at,[randomUUID(),randomUUID()]),{status:409});
 while(w.pickups.length<179)w.pickups.push({...w.pickups[0],id:randomUUID(),status:'delivered',received:0,returned:w.pickups[0].quantity});
 assert.throws(()=>run(),{status:409});
 w.pickups.at(-1).status='released';
 const next=run();
 assert.equal(next.pickups.length,180);
 assert.deepEqual(next.pickups.slice(0,3).map(p=>p.quantity),[6,3,5]);
 assert.equal(workspaceView(next,'test',at).stock.find(s=>s.id==='s4').available,0);
 const short=applyCommand(next,command('deliver',{targetId:next.pickups[0].id,received:2}),at);
 const returned=applyCommand(short,command('return-items',{targetId:next.pickups[0].id,totalReturned:4}),at);
 assert.equal(workspaceView(returned,'test',at).stock.find(s=>s.id==='s4').available,4);
});

test('oversized snapshots are rejected before storage',async()=>{
 const {id}=await newDemo();
 const w=await store.get(id);
 w.activity[0].message='冬'.repeat(120000);
 const adapter={...store,get:()=>w,put:()=>assert.fail('oversize write')};
 const response=await action(id,command('collect',{targetId:'p4'}),adapter);
 assert.equal(response.statusCode,409);
});

test('large UTF-8 workspace with revision metadata fits the marshalled document',async()=>{
 const {marshall}=await import('@aws-sdk/util-dynamodb');
 const {id,revise}=await sweaterRun();
 const w=await store.get(id);
 const next=applyCommand(w,revise,w.updatedAt,[randomUUID()]);
 const [first,second]=next.pickups;
 next.pickups=[];
 next.stock=[];
 next.requests=[];
 const site={name:'冬'.repeat(80),area:'冬'.repeat(60),item:'Sweaters',quantity:999};
 for(let i=0;i<60;i++){
   next.stock.push({...site,id:randomUUID()});
   next.requests.push({...site,id:randomUUID(),priority:'Normal',createdAt:w.updatedAt,neededBy:w.updatedAt});
 }
 for(let i=0;i<90;i++){
   const changeId=randomUUID();
   const previousId=randomUUID();
   const source=next.requests[i%60];
   for(const leg of [first,second]){
     next.pickups.push({...leg,stockId:next.stock[i%60].id,requestId:leg===first?source.id:next.requests[(i+1)%60].id,
       id:leg===first?changeId:randomUUID(),volunteer:'冬'.repeat(48),
       revision:{...leg.revision,changeId,previousId,fromRequestId:source.id}});
   }
 }
 next.activity=Array.from({length:60},()=>({...next.activity[0],id:randomUUID(),message:'冬'.repeat(260)}));
 next.applied=Array.from({length:240},()=>randomUUID());
 const item=marshall({id,version:next.version,workspace:next,expiresAt:1800000000});
 // Typed JSON includes the document wrappers and field delimiters in addition to UTF-8 data.
 assert.ok(Buffer.byteLength(JSON.stringify(item))<400*1024);
 assert.ok(Buffer.byteLength(JSON.stringify(next))<350000);
});

test('fresh previews retain prior reservations, rank deadlines and isolate unrelated items',()=>{
 const now='2026-01-01T12:00:00.000Z';
 const demo=initialWorkspace('demo',now);
 const held=applyCommand(demo,command('claim',{stockId:'s4',requestId:'n4',quantity:14,volunteer:'A',pickupBy:'2026-01-01T13:00:00.000Z'}),now);
 const before=workspaceView(held,'test',now);
 const projected=previewStock(before,'s4',12);
 assert.deepEqual(projected.requests.filter(r=>r.item==='Sweaters').map(r=>[r.planned,r.reserved]),[[7,14],[15,0]]);
 assert.deepEqual(projected.matches.filter(m=>m.stockId!=='s4'),before.matches.filter(m=>m.stockId!=='s4'));
 held.requests.find(r=>r.id==='n5').neededBy='2026-01-01T14:00:00.000Z';
 const later=workspaceView(held,'test','2026-01-01T14:30:00.000Z');
 // A cross-area trip takes 35 minutes. The stock still fits at 14:20, but not at 14:30.
 const feasible=workspaceView(held,'test','2026-01-01T14:20:00.000Z');
 assert.equal(previewStock(feasible,'s4',1).requests.find(r=>r.id==='n4').planned,11);
 assert.equal(previewStock(later,'s4',1).requests.find(r=>r.id==='n4').planned,0);
});

test('two stock forms from one revision cannot overwrite a saved count', async () => {
  const { id, workspace } = await newDemo();
  const adapter = simultaneousReads();
  const results = await Promise.all([23, 25].map(quantity => action(id, command('edit-stock', {
    targetId: 's4', quantity, planVersion: workspace.version,
  }), adapter)));
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  const latest = await store.get(id);
  assert.equal(latest.version, workspace.version + 1);
  assert.ok([23, 25].includes(latest.stock.find(batch => batch.id === 's4').quantity));
});

test('deployment policy can restrict workspace creation to expiring demos', async () => {
  const before = process.env.WARMROUTE_DEMO_ONLY;
  process.env.WARMROUTE_DEMO_ONLY = 'true';
  try {
    const result = await api({ method: 'POST', path: '/api/workspaces', body: '{"mode":"empty"}' }, store);
    assert.equal(result.statusCode, 403);
    const { workspace } = await newDemo();
    assert.equal(workspace.allowBlank, false);
  } finally {
    if (before === undefined) delete process.env.WARMROUTE_DEMO_ONLY;
    else process.env.WARMROUTE_DEMO_ONLY = before;
  }
});

test('expired demo items are hidden and stale writes cannot renew them', { skip: !process.env.WARMROUTE_TABLE }, async () => {
  const { dynamoClient } = await import('./store.mjs');
  const { DynamoDBDocumentClient, PutCommand } = await import('@aws-sdk/lib-dynamodb');
  const { id } = await newDemo();
  const current = await store.get(id);
  const client = DynamoDBDocumentClient.from(dynamoClient());
  await client.send(new PutCommand({
    TableName: process.env.WARMROUTE_TABLE,
    Item: { id, version: current.version, workspace: current, expiresAt: 1 },
  }));
  assert.equal(await store.get(id), undefined);
  assert.equal(await store.put(id, { ...current, version: current.version + 1 }, current.version), false);
});
