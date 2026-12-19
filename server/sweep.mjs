import { randomUUID } from 'node:crypto';
import { applyCommand } from './domain.mjs';
import { clearEnded } from './tracking.mjs';

export function expired(state,now){
  let next=state;
  for(const p of state.pickups){
    if(p.status==='claimed' && p.expiresAt && p.expiresAt<=now)
      next=applyCommand(next,{type:'expire',id:randomUUID(),targetId:p.id,role:'system',actor:'clock'},now);
  }
  return next;
}
export async function sweep(store,now=new Date().toISOString()){
  let released=0;
  for await(const id of store.due(now)){
    const state=await store.get(id);
    if(!state)continue;
    const next=expired(state,now);
    if(next!==state && await store.put(id,next,state.version)){
      released+=next.version-state.version;
      await clearEnded(store,id,state,next);
    }
  }
  return {released};
}
