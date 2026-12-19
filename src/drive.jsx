import {useState} from 'react';
import {alternateFor, applyCommand, workspaceView} from '../server/domain.mjs';
import {Button, Dialog, ErrorMessage, ScheduleTime} from './ui.jsx';

export function CopyText({text, label}) {
  const [notice,setNotice]=useState('');
  return <div className="copy-note" key={text}>
    <p>{text}</p>
    <Button onClick={async()=>{
      try { await navigator.clipboard.writeText(text); setNotice('Copied'); }
      catch { setNotice('Select the message above and copy it manually.'); }
    }}>{label}</Button> <span role="status">{notice}</span>
  </div>;
}

export function Load({workspace, legs, preview=false, copy=false}) {
  const first=legs[0];
  const source=workspace.stock.find(s=>s.id===first.stockId);
  const destination=p=>p.revision.leg==='back'?source.name:workspace.requests.find(r=>r.id===p.requestId).name;
  const onboard=legs.reduce((sum,p)=>sum+(p.status==='in_transit'?p.quantity:p.unaccounted),0);
  const instructions=legs.map(p=> (p.revision.leg==='back'?'Return ':'Deliver ')+p.quantity+' to '+destination(p)).join('. ');
  return <section className="load">
    <strong>{first.volunteer} · {first.revision.previousQuantity} {source.item.toLowerCase()} · {onboard} {legs.some(p=>p.status==='delivered' && p.unaccounted)?'still to resolve':'on board'}</strong>
    {legs.map(p=><div className="leg" key={p.id}>
      <span>{({keep:'Keep', send:'Send',back:'Return'})[p.revision.leg]} · {destination(p)}</span>
      <b>{p.quantity}</b>{p.eta && p.status==='in_transit' && <small>Est. <ScheduleTime at={p.eta}/></small>}
      {p.status==='delivered' && <small>{p.received} received · {p.returned??0} returned</small>}
      {p.revision.leg==='back' && <small>{p.returned} returned · {p.unaccounted} due</small>}
    </div>)}
    {preview && !legs.some(p=>p.revision.leg==='back') && <div className="leg">Return <b>0</b></div>}
    {copy && <CopyText label="Copy handoff" text={first.volunteer+', '+instructions+'. Record each receipt separately. Report actual counts and keep any balance for return.'}/>}
  </section>;
}

export function RevisionDialog({modal,workspace,onClose,submit,busy,error}){
  const {pickup,planVersion}=modal;
  const [value,setValue]=useState(modal.total??'');
  const [choice,setChoice]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const source=workspace.requests.find(r=>r.id===pickup.requestId);
  const privateDrive=workspace.member.role!=='demo';
  const others=source.reserved-pickup.quantity;
  const floor=0;
  const cap=source.delivered+others+pickup.quantity;
  const candidates=workspace.requests.filter(r=>alternateFor(source,r));
  const command={type:'revise-run',targetId:pickup.id,sourceTotal:Number(value),toRequestId:choice==='return'?null:choice,confirmed:true,planVersion};
  let after,problem;
  if(value!=='' && (Number(value)<floor || Number(value)>=cap)) problem=Number(value)<floor?'Other commitments require at least '+floor+'.':'Use Edit for this total.';
  if(!problem && value!=='' && choice){
    try {
      const next=applyCommand({...workspace,applied:[]},{...command,id:'preview'},workspace.checkedAt,['preview2','preview3']);
      after=workspaceView(next,workspace.storage,workspace.checkedAt);
    } catch(e){problem=e.message}
  }
  return <Dialog title="Change delivery" description={source.name+' · '+source.quantity+' requested · '+pickup.volunteer+' carrying '+pickup.quantity+' '+source.item.toLowerCase()} onClose={onClose} busy={busy}>
   <form onChange={()=>setConfirmed(false)} onSubmit={e=>{e.preventDefault();if(after && confirmed)submit(command,privateDrive?'Sent to driver for approval.':'Delivery changed.');}}>
    <p className="form-hint">{source.delivered} received · {others} held by others · Minimum {floor}</p>
    <label>New total requested from this drive, including items already received
     <input type="number" required autoFocus readOnly={privateDrive} min={floor} max={cap-1} value={value} onChange={e=>setValue(e.target.value)}/>
    </label>
    <fieldset className="choices"><legend>Where should extra items go?</legend>
     <small>Priority first, then deadline. Check the site, fit and journey directly.</small>
     {!candidates.length && <p>No other shelter has unassigned need for this item.</p>}
     {candidates.map(r=><label key={r.id}><input type="radio" name="site" checked={choice===r.id} onChange={()=>setChoice(r.id)}/>
       <span>{r.name} · {r.area} · {r.remaining} {r.item.toLowerCase()} needed · {r.priority}
       {r.neededBy && <> · {r.overdue?'Was due':'Due'} <ScheduleTime at={r.neededBy}/></>}</span></label>)}
     <label><input type="radio" name="site" checked={choice==='return'} onChange={()=>setChoice('return')}/>Return all extra items</label>
    </fieldset>
    <ErrorMessage message={problem||error}/>
    {after && <div aria-live="polite">
      <Load workspace={after} legs={after.pickups.filter(p=>p.revision?.changeId==='preview')} preview/>
      {after.requests.map(r=>{
        const old=workspace.requests.find(x=>x.id===r.id);
        if(r.id!==source.id && r.id!==choice && old.planned===r.planned)return null;
        return <p className="delta" key={r.id}>{r.name} · Reserved {old.reserved} → {r.reserved} · To assign {old.remaining} → {r.remaining} · Planned {old.planned} → {r.planned}</p>
      })}
    </div>}
    <label className="confirm"><input type="checkbox" disabled={!after} checked={confirmed} onChange={e=>{e.stopPropagation();setConfirmed(e.target.checked)}}/>{privateDrive?'I checked the destinations and travel estimates. Send this proposal to the driver.':'I confirmed the change with the driver and every affected shelter.'}</label>
    <div className="dialog-actions"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={busy||!after||!confirmed}>{privateDrive?'Request approval':'Confirm change'}</Button></div>
   </form>
  </Dialog>
}
