import { randomUUID } from 'node:crypto';
import { applyCommand } from './domain.mjs';
import { clearEnded } from './tracking.mjs';
import { notify, remind } from './notifications.mjs';
import { commitWorkspace } from './commit.mjs';

export function expired(state,now){
  let next=state;
  for(const p of state.pickups){
    if(p.status==='claimed' && p.expiresAt && p.expiresAt<=now)
      next=applyCommand(next,{type:'expire',id:randomUUID(),targetId:p.id,role:'system',actor:'clock'},now);
  }
  // All due releases are one conditional save and one passbook line.
  if (next !== state) next.version = state.version + 1;
  return next;
}
export async function sweep(store,now=new Date().toISOString()){
  let released=0, reminded=0;
  for await(const id of store.due(now)){
    const state=await store.get(id);
    if(!state)continue;
    const next=expired(state,now);
    let latest=state;
    if(next!==state && await commitWorkspace(store,{id,before:state,after:next,action:{type:'expire'},actor:{role:'system',actor:'clock'},at:now})){
      released += state.pickups.filter(p => p.status === 'claimed' && p.expiresAt && p.expiresAt <= now).length;
      latest=next;
      await clearEnded(store,id,state,next);
      await notify(store,id,state,next,{type:'expire',actor:'clock'});
    }
    reminded+=(await remind(store,id,latest,now).catch(error=>{console.error('Reminder failed:',error.message);return {notified:0}})).notified;
  }
  return {released,reminded};
}
