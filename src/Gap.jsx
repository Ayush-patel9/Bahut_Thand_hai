import {useState} from 'react';
import {Button, ScheduleTime} from './ui.jsx';
import {CopyText} from './drive.jsx';

export function Gap({workspace,go}) {
  const [site,setSite]=useState('');
  const {pickups}=workspace;
  const requests=workspace.requests.filter(r=>!r.archived);
  const stock=workspace.stock.filter(s=>!s.archived);
  if (!requests.length) return null;
  const points=stock.filter(s=>s.inspected===true);
  const point=points.find(s=>s.id===site);
  const shortages=requests.filter(r=>!r.stale && r.neededBy>workspace.checkedAt && r.remaining>r.planned);
  const attention=pickups.filter(p=>p.surplus || p.proposal || (p.status==='in_transit' && p.eta<workspace.checkedAt));
  const groups=new Map();
  for(const r of requests.filter(r=>r.neededBy && !r.stale)){
    const key=[r.item,r.size].join(' ').trim();
    const g=groups.get(key) || {total:0,received:0};
    g.total+=r.quantity;
    g.received+=Math.min(r.quantity,r.deliveredOnTime);
    groups.set(key,g);
  }
  return <section className="panel gap-board">
    <div className="section-head"><div><h2>Tonight Gap</h2>
      <p>Open need drops only after receipt. The gap also credits trips estimated to arrive by the deadline.</p>
    </div><Button onClick={()=>go('requests')}>Review needs</Button></div>
    {attention.length>0 && <div className="dispatch-warning">
      <b>{attention.length} {attention.length===1?'load needs':'loads need'} review</b>
      <Button onClick={()=>go('pickups')}>Review pickups</Button>
    </div>}
    {requests.map(r=><div key={r.id} className="gap-line">
      <div><strong>{r.name}</strong><small>{r.item} {r.size} · {r.neededBy?<ScheduleTime at={r.neededBy}/>: 'No deadline'}</small></div>
      {r.stale ? <strong>Reconfirm need</strong> : <>
        <span>{r.outstanding} open</span><span>{r.inbound} expected</span>
        <strong>{r.gap===null?'No deadline':r.gap+' gap'}</strong></>}
    </div>)}
    <p>Received by deadline {Array.from(groups,([key,g])=>key+' '+g.received+'/'+g.total).join(' · ') || '—'}. Excluded {requests.filter(r=>r.stale||!r.neededBy).length} unconfirmed or undated requests.</p>
    <small>Travel estimates use 15 minutes within an area and 35 across areas. Reconfirm requests after 24 hours.</small>
    {shortages.length>0 && workspace.member.role==='coordinator' && points.length>0 && <details>
      <summary>Share unmet supply needs</summary>
      <label>Confirm a receiving point
        <select value={site} onChange={e=>setSite(e.target.value)}>
          <option value="">Select a staffed point</option>
          {points.map(s=><option value={s.id} key={s.id}>{s.name} · {s.area}</option>)}
        </select>
      </label>
      {point && <CopyText label="Copy current shortage" text={'Please bring clean, usable donations to '+point.name+', '+point.area+'. '+shortages.map(r=>
        (r.remaining-r.planned)+' '+r.item+' '+(r.size||'')+' needed by '+new Date(r.neededBy).toLocaleString()+' (confirmed '+new Date(r.verifiedAt).toLocaleString()+')').join('. ')+'. Check availability before travelling.'}/>}
    </details>}
  </section>;
}
