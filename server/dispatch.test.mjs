import test from 'node:test';
import assert from 'node:assert/strict';
import {bestRoute,summary} from '../src/dispatch.mjs';
import {sweep} from './sweep.mjs';
import {initialWorkspace,workspaceView} from './domain.mjs';

test('stop limits override nearest-first and exclude unreachable roads',()=>{
  const matrix=[[0,20,30],[20,0,40],[30,50,0]];
  assert.deepEqual(bestRoute(matrix,[100,45]),{path:[0,2,1],seconds:80});
  assert.equal(bestRoute(matrix,[35,45]),null);
  matrix[2][1]=null;
  assert.equal(bestRoute(matrix,[100,45]),null);
  assert.deepEqual(bestRoute(matrix,[100,100]),{path:[0,1,2],seconds:60});
});

test('area shortage excludes unconfirmed needs and does not count reservations as received',()=>{
  const now='2026-12-19T08:00:00.000Z';
  const view=workspaceView(initialWorkspace('replay',now),'test',now);
  view.requests.find(r=>r.quantity===20).stale=true;
  const row=view.requests.find(r=>r.quantity===40);
  row.reserved=40;
  const metrics=summary(view,'Blankets');
  assert.deepEqual(metrics.regions,[['North',40]]);
  assert.equal(metrics.received,0);
  assert.equal(metrics.floor,0);
});

test('simultaneous scheduled sweeps release an expired hold once and preserve collected custody',async()=>{
  const now='2026-12-19T08:00:00.000Z';
  let state=initialWorkspace('demo',now);
  for(const p of state.pickups)p.expiresAt=now;
  const db={
    async *due(){yield 'drive';},
    async get(id){return id?.startsWith('note:')?undefined:structuredClone(state);},
    async put(id,next,version){
      if(id.startsWith('note:'))return true;
      if(version!==state.version)return false;
      state=structuredClone(next);
      return true;
    }
  };
  const result=await Promise.all([sweep(db,now),sweep(db,now)]);
  assert.equal(result[0].released+result[1].released,1);
  assert.equal(state.pickups.find(p=>p.id==='p3').status,'in_transit');
  assert.equal(state.pickups.find(p=>p.id==='p4').status,'released');
  assert.equal(state.activity.filter(e=>e.kind==='expire').length,1);
});
