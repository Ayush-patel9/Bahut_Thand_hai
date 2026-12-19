import {lazy,Suspense,useState,useEffect,useSyncExternalStore} from 'react';
import {Button,Select} from './ui.jsx';
import {bestRoute,summary} from './dispatch.mjs';
import {ITEMS,travelMinutes} from '../server/domain.mjs';
// The map library loads only when a map is on screen, not with the first page.
const ShortageMap=lazy(()=>import('./ShortageMap.jsx'));
const LiveTrips=lazy(()=>import('./Tracking.jsx').then((module)=>({default:module.LiveTrips})));
const ShareLocation=lazy(()=>import('./Tracking.jsx').then((module)=>({default:module.ShareLocation})));
import {MyProfile} from './Directory.jsx';
import {dateTime,formatNumber,msg,t,tm} from './i18n.mjs';

const places={'Delhi NCR':[28.6139,77.209],'Kolkata':[22.5726,88.3639]};
function subscribeAlerts(update) {
  window.addEventListener('warmroute-alerts',update);
  window.addEventListener('storage',update);
  return ()=>{
    window.removeEventListener('warmroute-alerts',update);
    window.removeEventListener('storage',update);
  };
}

function useAlerts(id,actor) {
  const key='alerts-'+id+'-'+actor;
  const enabled=useSyncExternalStore(subscribeAlerts,()=>localStorage.getItem(key)==='yes');
  function toggle(value) {
    localStorage.setItem(key,value?'yes':'no');
    window.dispatchEvent(new Event('warmroute-alerts'));
  }
  return [enabled,toggle];
}

export function Alerts({workspace,id}){
  const actor=workspace?.member.actor;
  const [enabled]=useAlerts(id,actor);
  useEffect(()=>{
    if(!enabled || workspace?.member.role!=='volunteer' ||
      !('Notification' in window) || Notification.permission!=='granted')return;
    const mine=workspace.pickups.filter(p=>p.owner===actor &&
      (p.proposal || p.surplus || (p.status==='claimed' && Date.parse(p.pickupBy)-Date.now()<900000)));
    const signature=JSON.stringify(mine.map(p=>[p.id,p.proposal?.id,p.surplus]));
    const k='last-alert-'+id+'-'+actor;
    if(!mine.length){sessionStorage.removeItem(k);return;}
    if(sessionStorage.getItem(k)===signature)return;
    const options={tag:'warmroute-'+id+'-'+actor,body:t('Check Pickups for a deadline or revised route.')};
    sessionStorage.setItem(k,signature);
    async function show() {
      if(navigator.serviceWorker?.controller){
        const registration=await navigator.serviceWorker.ready;
        await registration.showNotification('WarmRoute',options);
      }else new Notification('WarmRoute',options);
    }
    show().catch(()=>{
      // Let the next refresh retry a failed reminder without erasing a newer one.
      if(sessionStorage.getItem(k)===signature)sessionStorage.removeItem(k);
    });
  },[workspace,id,actor,enabled]);
  return null;
}

function Pledges({workspace:w,send,busy}){
  return <>
    <form className="field-row" onSubmit={e=>{
      e.preventDefault();
      const fields=new FormData(e.currentTarget);
      send({type:'pledge',stockId:fields.get('lot'),quantity:Number(fields.get('amount'))},msg('Pledge pending inspection.'));
    }}>
      <Select name="lot" aria-label={t('Receiving lot')} required>{w.stock.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.name} · {t(s.item)} {s.size && t(s.size)}</option>)}</Select>
      <input type="number" aria-label={t('Pledged count')} name="amount" min="1" max="999" required placeholder={t('Count')}/>
      <Button type="submit" disabled={busy||!w.stock.length}>{t('Log pledge')}</Button>
    </form>
    <small>{t('Pending donations do not affect usable stock. Select an existing receiving lot.')}</small>
    {w.pledges.map(p=>{
      const s=w.stock.find(s=>s.id===p.stockId);
      return <div className="field-record" key={p.id}>
        <b>{s.name} · {formatNumber(p.quantity)} {t(s.item)} {s.size && t(s.size)}</b> · {t(p.status)} {p.accepted}
        {p.status==='pending' && <form className="field-row" onSubmit={e=>{
          e.preventDefault();
          send({type:'receive-pledge',targetId:p.id,quantity:Number(e.currentTarget.elements.count.value),inspected:true},msg('Inspected items added.'));
        }}>
          <input name="count" aria-label={t('Accepted quantity')} type="number" required min="1" max={p.quantity} defaultValue={p.quantity}/>
          <label><input type="checkbox" required/> {t('Inspected')}</label>
          <Button type="submit" disabled={busy}>{t('Receive stock')}</Button>
          <Button disabled={busy} onClick={()=>send({type:'cancel-pledge',targetId:p.id},msg('Pledge cancelled.'))}>{t('Cancel pledge')}</Button>
        </form>}
      </div>;
    })}
  </>;
}

function Planner({w,city}){
  const [start,setStart]=useState(w.stock[0]?.id);
  const [ids,setIds]=useState([]);
  const [pins,setPins]=useState({});
  const [answer,setAnswer]=useState('');
  const [running,setRunning]=useState(false);
  const depot=w.stock.find(s=>s.id===start);
  const stops=w.requests.filter(r=>!r.stale && r.outstanding);
  const points=[depot,...stops.filter(r=>ids.includes(r.id))].filter(Boolean);
  const key=JSON.stringify([w.version,points.map(p=>p.id),pins]);
  async function route(live){
    setRunning(true);
    try{
      let matrix=points.map(a=>points.map(b=>travelMinutes(a,b)*60));
      if(live){
        const coords=points.map(p=>{
          const pair=(pins[p.id]||'').split(',').map(v=>v.trim());
          if(pair.length!==2||pair.some(v=>!v||!Number.isFinite(Number(v)))||Math.abs(pair[0])>90||Math.abs(pair[1])>180)
            throw Error(msg('Enter latitude, longitude for every stop.'));
          return Number(pair[1])+','+Number(pair[0]);
        });
        const res=await fetch('https://router.project-osrm.org/table/v1/driving/'+coords.join(';')+'?annotations=duration',{signal:AbortSignal.timeout(10000)});
        matrix=(await res.json()).durations;
        if(!matrix)throw Error(msg('No data'));
      }
      const limits=points.slice(1).map(r=>r.neededBy?(Date.parse(r.neededBy)-Date.now())/1000:Infinity);
      const plan=bestRoute(matrix,limits);
      const result=plan?plan.path.map(i=>points[i].name).join(' → ')+' · '+t('{minutes} minutes',{minutes:Math.ceil(plan.seconds/60)}):t('No feasible route');
      setAnswer({key,text:(live?'OSRM':t('Estimate'))+' · '+result});
    }catch(e){setAnswer({key,text:tm(e.message)})}finally{setRunning(false)}
  }
  return <section className="panel"><h2>{t('Route planner')}</h2>
    <label>{t('Start')}<Select onChange={e=>setStart(e.target.value)} value={start||''}>{w.stock.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}</Select></label>
    <h3>{t('Stops')} · {formatNumber(points.length-1)}/{formatNumber(6)}</h3>
    {stops.map(r=><label key={r.id}><input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id)&&points.length>=7}
      onChange={e=>setIds(e.target.checked?[...ids,r.id]:ids.filter(x=>x!==r.id))}/> {r.name} · {r.area} · {formatNumber(r.outstanding)} {t(r.item)}</label>)}
    <Button disabled={running||!depot||points.length<2} onClick={()=>route(false)}>{t('Estimate')}</Button>
    <details><summary>{t('Road times')} · OpenStreetMap / OSRM</summary>
      <small>{t('Only submit public meeting points. Coordinates go to the OSRM demo service. No live traffic or service time. This preview never changes a mission.')}</small>
      {points.map(p=><label key={p.id}>{p.name}<input value={pins[p.id]||''} placeholder={places[city].join(', ')} onChange={e=>setPins({...pins,[p.id]:e.target.value})}/></label>)}
      <Button disabled={running||!depot||points.length<2} onClick={()=>route(true)}>{t('Road times')}</Button>
    </details>
    <p role="status">{running?'…':answer.key===key?answer.text:''}</p>
  </section>;
}

export function Dispatch({workspace:w,id,send,busy,go}){
  const [city,setCity]=useState(localStorage.getItem('field-city')||'Delhi NCR');
  const [weather,setWeather]=useState(null);
  const [alerts,toggle]=useAlerts(id,w.member.actor);
  const [item,setItem]=useState(w.requests[0]?.item||ITEMS[0]);
  // Built-in categories are translated. Categories a coordinator adds show under their own name.
  const s=summary(w,item);
  const trips=w.pickups.filter(p=>p.owner===w.member.actor && ['in_transit','claimed','return_due'].includes(p.status));
  async function loadWeather(){
    const [lat,lon]=places[city];
    setWeather({city,value:'…'});
    try{
      const res=await fetch('https://api.open-meteo.com/v1/forecast?latitude='+lat+'&longitude='+lon+'&current=temperature_2m,precipitation&timezone=Asia%2FKolkata',{signal:AbortSignal.timeout(8000)});
      const {current}=await res.json();
      setWeather({city,value:current.temperature_2m+' °C · '+current.precipitation+' mm · '+current.time.replace('T',' ')+' IST'});
    }catch{setWeather({city,value:t('No data')})}
  }
  return <div className="dispatch">
    <div className="field-row"><h1>{t('Dispatch')}</h1>
      <Select aria-label={t('City')} value={city} onChange={e=>{setCity(e.target.value);localStorage.setItem('field-city',e.target.value)}}>{Object.keys(places).map(c=><option key={c} value={c}>{t(c)}</option>)}</Select>
    </div>
    <section className="panel"><div className="field-row"><h2>{t('Weather')} · {t(city)}</h2><Button onClick={loadWeather}>{t('Check weather')}</Button><b role="status">{weather?.city===city?weather.value:''}</b><a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></div></section>
    {w.member.role==='volunteer' && <section className="panel"><div className="field-row"><h2>{t('My trips')}</h2>
      <Button onClick={async()=>{
        if(alerts || ('Notification' in window && await Notification.requestPermission()==='granted')){
          toggle(!alerts);
        }else window.alert(t('Browser notifications unavailable or denied.'));
      }}>{t('Pickup alerts')} {alerts?'✓':'○'}</Button><Button onClick={()=>go('pickups')}>{t('Pickups')}</Button></div>
      {!trips.length && <p>{t('No active trips')}</p>}
      <Suspense fallback={null}><ShareLocation key={id} id={id} trips={trips}/></Suspense>
      {trips.map(p=><div key={p.id} className="field-record"><b>{formatNumber(p.quantity)} {t(w.requests.find(r=>r.id===p.requestId).item)} → {p.status==='return_due'?w.stock.find(r=>r.id===p.stockId).name:w.requests.find(r=>r.id===p.requestId).name}</b>
        <p>{p.status==='claimed'?t('Pickup cutoff'):t('Estimated arrival')} · {dateTime(p.status==='claimed'?p.pickupBy:p.eta)}</p>
        {p.status==='claimed' && <Button disabled={busy} onClick={()=>send({type:'collect',targetId:p.id},msg('Collect'))}>{t('Collect')}</Button>}
        {p.proposal && <><p>{tm(p.proposal.preview)}</p>{[['accept-plan',msg('Accept route')],['decline-plan',msg('Decline change')]].map(([type,label])=><Button key={type} disabled={busy} onClick={()=>send({type,targetId:p.id,proposalId:p.proposal.id},label)}>{t(label)}</Button>)}</>}
      </div>)}</section>}
    {w.member.role==='volunteer' && <MyProfile workspace={w} send={send} busy={busy}/>}
    <Suspense fallback={null}>
      {w.member.role==='coordinator' && <LiveTrips key={id} id={id} workspace={w}/>}
      <ShortageMap requests={w.requests.filter(r=>!r.archived)} items={w.catalog.items} demo={w.mode==="demo"} item={item} setItem={setItem}/>
    </Suspense>
    <div className="field-columns"><section className="panel"><h2>{t('Open need by area')}</h2>
      {s.regions.length===0 && <p>{t('No confirmed requests')}</p>}
      {s.regions.map(([area,n])=><div className="heat" key={area} style={{backgroundColor:'rgba(230,106,48,'+(0.04+0.42*n/Math.max(1,s.regions[0][1]))+')'}}><span>{area}</span><b>{formatNumber(n)}</b></div>)}
      {[[msg('Received'),formatNumber(s.received)],[msg('Open'),formatNumber(s.open)],[msg('Lowest coverage'),s.floor===null?'—':formatNumber(s.floor)+'%'],[msg('Oldest urgent request'),t('{minutes} minutes',{minutes:s.waiting})],[msg('Above target'),formatNumber(s.extra)]].map(([label,v])=><div key={label} className="heat"><span>{t(label)}</span><b>{v}</b></div>)}
    </section><Planner w={w} city={city}/></div>
    {['demo','coordinator'].includes(w.member.role) && <section className="panel"><h2>{t('Pledges')}</h2><Pledges workspace={w} send={send} busy={busy}/></section>}
  </div>;
}
