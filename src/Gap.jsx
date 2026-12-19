import {useState} from 'react';
import {Button, ScheduleTime} from './ui.jsx';
import {CopyText} from './drive.jsx';
import { dateTime, formatNumber, t, tn } from './i18n.mjs';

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
    <div className="section-head"><div><h2>{t("Tonight Gap")}</h2>
      <p>{t("Open need drops only after receipt. The gap also credits trips estimated to arrive by the deadline.")}</p>
    </div><Button onClick={()=>go('requests')}>{t("Review needs")}</Button></div>
    {attention.length>0 && <div className="dispatch-warning">
      <b>{tn(attention.length,'{count} load needs review','{count} loads need review')}</b>
      <Button onClick={()=>go('pickups')}>{t("Review pickups")}</Button>
    </div>}
    {requests.map(r=><div key={r.id} className="gap-line">
      <div><strong>{r.name}</strong><small>{t(r.item)} {r.size && t(r.size)} · {r.neededBy?<ScheduleTime at={r.neededBy}/>: t('No deadline')}</small></div>
      {r.stale ? <strong>{t("Reconfirm need")}</strong> : <>
        <span>{t('{outstanding} open',{outstanding:r.outstanding})}</span><span>{t('{inbound} expected',{inbound:r.inbound})}</span>
        <strong>{r.gap===null?t('No deadline'):t('{gap} gap',{gap:r.gap})}</strong></>}
    </div>)}
    <p>{t('Received by deadline {groups}. Excluded {count} unconfirmed or undated requests.',{groups:Array.from(groups,([key,g])=>key.split(' ').map(part=>t(part)).join(' ')+' '+formatNumber(g.received)+'/'+formatNumber(g.total)).join(' · ') || '—',count:requests.filter(r=>r.stale||!r.neededBy).length})}</p>
    <small>{t("Travel estimates use 15 minutes within an area and 35 across areas. Reconfirm requests after 24 hours.")}</small>
    {shortages.length>0 && workspace.member.role==='coordinator' && points.length>0 && <details>
      <summary>{t("Share unmet supply needs")}</summary>
      <label>{t("Confirm a receiving point")}
        <select value={site} onChange={e=>setSite(e.target.value)}>
          <option value="">{t("Select a staffed point")}</option>
          {points.map(s=><option value={s.id} key={s.id}>{s.name} · {s.area}</option>)}
        </select>
      </label>
      {point && <CopyText label={t("Copy current shortage")} text={t('Please bring clean, usable donations to {name}, {area}.',{name:point.name,area:point.area})+' '+shortages.map(r=>
        t('{count} {item} {size} needed by {time} (confirmed {confirmed})',{count:r.remaining-r.planned,item:t(r.item),size:r.size?t(r.size):'',time:dateTime(r.neededBy),confirmed:dateTime(r.verifiedAt)})).join('. ')+'. '+t('Check availability before travelling.')}/>}
    </details>}
  </section>;
}
