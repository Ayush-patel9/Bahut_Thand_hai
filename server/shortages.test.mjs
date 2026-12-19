import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,initialWorkspace,workspaceView} from './domain.mjs';
import {groupShortages} from '../src/shortages.mjs';

test('map subtracts receipts but keeps claimed and in-transit items',()=>{
  const {requests}=workspaceView(initialWorkspace('demo'));
  assert.deepEqual(groupShortages(requests,'Blankets').sites.map(s=>s.total),[40,36]);
  assert.equal(groupShortages(requests,'Blankets','Urgent').mapped,36);
  assert.equal(groupShortages(requests,'Jackets').mapped,23);
});

test('map combines nearby requests at one pin and separates stale or missing locations',()=>{
  const r={item:'Blankets',outstanding:9,mapPoint:[28,77]};
  const result=groupShortages([r,r,{...r,mapPoint:null},{...r,stale:true},{...r,outstanding:0}],'Blankets');
  assert.deepEqual([result.mapped,result.unmapped,result.stale,result.sites.length],[18,9,1,1]);
});

test('coordinates are optional, bounded, rounded and removable',()=>{
  const now=new Date().toISOString();
  const w=initialWorkspace('empty',now);
  const cmd={id:'request1',type:'add-request',name:'West',area:'Park',priority:'High',quantity:8,item:'Blankets'};
  for(const mapPoint of [[1],[0,181],[-86,0],['1',2],[NaN,2],{}]){
    assert.throws(()=>applyCommand(w,{...cmd,mapPoint},now),/latitude/);
  }
  const added=applyCommand(w,{...cmd,mapPoint:[22.574,88.368]},now);
  const edit={...cmd,id:'change1',type:'edit-request',targetId:cmd.id};
  assert.deepEqual(applyCommand(added,edit,now).requests[0].mapPoint,[22.57,88.37]);
  assert.equal(applyCommand(added,{...edit,mapPoint:null},now).requests[0].mapPoint,undefined);
});
