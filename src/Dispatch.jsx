import ShortageMap from './ShortageMap.jsx';
import {useState,useEffect,useSyncExternalStore} from 'react';
import {Button,Select} from './ui.jsx';
import {bestRoute,summary} from './dispatch.mjs';
import {ITEMS,travelMinutes} from '../server/domain.mjs';
import {LiveTrips,ShareLocation} from './Tracking.jsx';
import {MyProfile} from './Directory.jsx';

const places={'Delhi NCR':[28.6139,77.209],'Kolkata':[22.5726,88.3639]};
const labels={
  en:['Dispatch','Weather','Check weather','Open need by area','Received','Open','Lowest coverage','Oldest urgent request','Route planner','Start','Stops','Estimate','Road times','No feasible route','No confirmed requests','Pickup alerts','Pickups','No data','minutes','Blankets','Jackets','Sweaters','Winter kits','My trips','Estimated arrival','Pickup cutoff','Accept route','Decline change','Collect','No active trips','Pledges','Above target'],
  hi:['वितरण','मौसम','मौसम देखें','क्षेत्र के अनुसार शेष ज़रूरत','प्राप्त','शेष','न्यूनतम पूर्ति','सबसे पुरानी तत्काल मांग','मार्ग योजना','शुरुआत','पड़ाव','अनुमान','सड़क मार्ग का समय','समय पर पहुँचना संभव नहीं','कोई पुष्ट अनुरोध नहीं','पिकअप सूचनाएँ','पिकअप','जानकारी उपलब्ध नहीं','मिनट','कंबल','जैकेट','स्वेटर','सर्दी की किट','मेरी यात्राएँ','अनुमानित आगमन','पिकअप की समय सीमा','मार्ग स्वीकार करें','बदलाव अस्वीकार करें','सामान लिया','कोई सक्रिय यात्रा नहीं','दान का वादा','लक्ष्य से अधिक'],
  bn:['বিতরণ','আবহাওয়া','আবহাওয়া দেখুন','এলাকা অনুযায়ী বাকি চাহিদা','প্রাপ্ত','বাকি','সর্বনিম্ন পূরণ','সবচেয়ে পুরোনো জরুরি চাহিদা','পথ পরিকল্পনা','শুরু','গন্তব্য','আনুমানিক সময়','সড়কপথে সময়','সময়ের মধ্যে পৌঁছানো সম্ভব নয়','নিশ্চিত অনুরোধ নেই','পিকআপ বিজ্ঞপ্তি','পিকআপ','তথ্য নেই','মিনিট','কম্বল','জ্যাকেট','সোয়েটার','শীতের কিট','আমার যাত্রা','সম্ভাব্য পৌঁছানোর সময়','পিকআপের সময়সীমা','পথ গ্রহণ করুন','পরিবর্তন প্রত্যাখ্যান','সংগ্রহ করেছি','চলমান যাত্রা নেই','দানের প্রতিশ্রুতি','লক্ষ্যের বেশি']
};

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
    const options={tag:'warmroute-'+id+'-'+actor,body:'Check Pickups for a deadline or revised route.'};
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
      send({type:'pledge',stockId:fields.get('lot'),quantity:Number(fields.get('amount'))},'Pledge pending inspection.');
    }}>
      <Select name="lot" aria-label="Receiving lot" required>{w.stock.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.name} · {s.item} {s.size}</option>)}</Select>
      <input type="number" aria-label="Pledged count" name="amount" min="1" max="999" required placeholder="Count"/>
      <Button type="submit" disabled={busy||!w.stock.length}>Log pledge</Button>
    </form>
    <small>Pending donations do not affect usable stock. Select an existing receiving lot.</small>
    {w.pledges.map(p=>{
      const s=w.stock.find(s=>s.id===p.stockId);
      return <div className="field-record" key={p.id}>
        <b>{s.name} · {p.quantity} {s.item} {s.size}</b> · {p.status} {p.accepted}
        {p.status==='pending' && <form className="field-row" onSubmit={e=>{
          e.preventDefault();
          send({type:'receive-pledge',targetId:p.id,quantity:Number(e.currentTarget.elements.count.value),inspected:true},'Inspected items added.');
        }}>
          <input name="count" aria-label="Accepted quantity" type="number" required min="1" max={p.quantity} defaultValue={p.quantity}/>
          <label><input type="checkbox" required/> Inspected</label>
          <Button type="submit" disabled={busy}>Receive stock</Button>
          <Button disabled={busy} onClick={()=>send({type:'cancel-pledge',targetId:p.id},'Pledge cancelled.')}>Cancel pledge</Button>
        </form>}
      </div>;
    })}
  </>;
}

function Planner({w,t,city}){
  const itemLabel=name=>ITEMS.includes(name)?t[19+ITEMS.indexOf(name)]:name;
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
            throw Error('Enter latitude, longitude for every stop.');
          return Number(pair[1])+','+Number(pair[0]);
        });
        const res=await fetch('https://router.project-osrm.org/table/v1/driving/'+coords.join(';')+'?annotations=duration',{signal:AbortSignal.timeout(10000)});
        matrix=(await res.json()).durations;
        if(!matrix)throw Error(t[17]);
      }
      const limits=points.slice(1).map(r=>r.neededBy?(Date.parse(r.neededBy)-Date.now())/1000:Infinity);
      const plan=bestRoute(matrix,limits);
      const result=plan?plan.path.map(i=>points[i].name).join(' → ')+' · '+Math.ceil(plan.seconds/60)+' '+t[18]:t[13];
      setAnswer({key,text:(live?'OSRM':t[11])+' · '+result});
    }catch(e){setAnswer({key,text:e.message})}finally{setRunning(false)}
  }
  return <section className="panel"><h2>{t[8]}</h2>
    <label>{t[9]}<Select onChange={e=>setStart(e.target.value)} value={start||''}>{w.stock.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}</Select></label>
    <h3>{t[10]} · {points.length-1}/6</h3>
    {stops.map(r=><label key={r.id}><input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id)&&points.length>=7}
      onChange={e=>setIds(e.target.checked?[...ids,r.id]:ids.filter(x=>x!==r.id))}/> {r.name} · {r.area} · {r.outstanding} {itemLabel(r.item)}</label>)}
    <Button disabled={running||!depot||points.length<2} onClick={()=>route(false)}>{t[11]}</Button>
    <details><summary>{t[12]} · OpenStreetMap / OSRM</summary>
      <small>Only submit public meeting points. Coordinates go to the OSRM demo service. No live traffic or service time. This preview never changes a mission.</small>
      {points.map(p=><label key={p.id}>{p.name}<input value={pins[p.id]||''} placeholder={places[city].join(', ')} onChange={e=>setPins({...pins,[p.id]:e.target.value})}/></label>)}
      <Button disabled={running||!depot||points.length<2} onClick={()=>route(true)}>{t[12]}</Button>
    </details>
    <p role="status">{running?'…':answer.key===key?answer.text:''}</p>
  </section>;
}

export function Dispatch({workspace:w,id,send,busy,go}){
  const [lang,language]=useState(localStorage.getItem('field-lang')||'en');
  const [city,setCity]=useState(localStorage.getItem('field-city')||'Delhi NCR');
  const [weather,setWeather]=useState(null);
  const [alerts,toggle]=useAlerts(id,w.member.actor);
  const [item,setItem]=useState(w.requests[0]?.item||ITEMS[0]);
  const t=labels[lang]||labels.en;
  // Built-in categories are translated. Categories a coordinator adds show under their own name.
  const itemLabel=name=>ITEMS.includes(name)?t[19+ITEMS.indexOf(name)]:name;
  const s=summary(w,item);
  const trips=w.pickups.filter(p=>p.owner===w.member.actor && ['in_transit','claimed','return_due'].includes(p.status));
  async function loadWeather(){
    const [lat,lon]=places[city];
    setWeather({city,value:'…'});
    try{
      const res=await fetch('https://api.open-meteo.com/v1/forecast?latitude='+lat+'&longitude='+lon+'&current=temperature_2m,precipitation&timezone=Asia%2FKolkata',{signal:AbortSignal.timeout(8000)});
      const {current}=await res.json();
      setWeather({city,value:current.temperature_2m+' °C · '+current.precipitation+' mm · '+current.time.replace('T',' ')+' IST'});
    }catch{setWeather({city,value:t[17]})}
  }
  return <div lang={lang} className="dispatch">
    <div className="field-row"><h1>{t[0]}</h1><Select aria-label="Field language" value={lang} onChange={e=>{language(e.target.value);localStorage.setItem('field-lang',e.target.value)}}>
      <option value="en">English</option><option value="hi">हिन्दी</option><option value="bn">বাংলা</option></Select>
      <Select aria-label="City" value={city} onChange={e=>{setCity(e.target.value);localStorage.setItem('field-city',e.target.value)}}>{Object.keys(places).map(c=><option key={c}>{c}</option>)}</Select>
    </div>
    <section className="panel"><div className="field-row"><h2>{t[1]} · {city}</h2><Button onClick={loadWeather}>{t[2]}</Button><b role="status">{weather?.city===city?weather.value:''}</b><a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></div></section>
    {w.member.role==='volunteer' && <section className="panel"><div className="field-row"><h2>{t[23]}</h2>
      <Button onClick={async()=>{
        if(alerts || ('Notification' in window && await Notification.requestPermission()==='granted')){
          toggle(!alerts);
        }else window.alert('Browser notifications unavailable or denied.');
      }}>{t[15]} {alerts?'✓':'○'}</Button><Button onClick={()=>go('pickups')}>{t[16]}</Button></div>
      {!trips.length && <p>{t[29]}</p>}
      {w.member.role!=='demo' && <ShareLocation id={id} trips={trips}/>}
      {trips.map(p=><div key={p.id} className="field-record"><b>{p.quantity} {itemLabel(w.requests.find(r=>r.id===p.requestId).item)} → {p.status==='return_due'?w.stock.find(r=>r.id===p.stockId).name:w.requests.find(r=>r.id===p.requestId).name}</b>
        <p>{p.status==='claimed'?t[25]:t[24]} · {new Date(p.status==='claimed'?p.pickupBy:p.eta).toLocaleString(lang+'-IN')}</p>
        {p.status==='claimed' && <Button disabled={busy} onClick={()=>send({type:'collect',targetId:p.id},t[28])}>{t[28]}</Button>}
        {p.proposal && <><p>{p.proposal.preview}</p>{['accept-plan','decline-plan'].map((type,i)=><Button key={type} disabled={busy} onClick={()=>send({type,targetId:p.id,proposalId:p.proposal.id},t[26+i])}>{t[26+i]}</Button>)}</>}
      </div>)}</section>}
    {w.member.role==='volunteer' && <MyProfile workspace={w} send={send} busy={busy}/>}
    {w.member.role==='coordinator' && w.member.role!=='demo' && <LiveTrips id={id} workspace={w}/>}
    <ShortageMap requests={w.requests.filter(r=>!r.archived)} items={w.catalog.items} demo={w.mode==="demo"} lang={lang} t={t} item={item} setItem={setItem}/>
    <div className="field-columns"><section className="panel"><h2>{t[3]}</h2>
      {s.regions.length===0 && <p>{t[14]}</p>}
      {s.regions.map(([area,n])=><div className="heat" key={area} style={{backgroundColor:'rgba(230,106,48,'+(0.04+0.42*n/Math.max(1,s.regions[0][1]))+')'}}><span>{area}</span><b>{n}</b></div>)}
      {[[4,s.received],[5,s.open],[6,s.floor===null?'—':s.floor+'%'],[7,s.waiting+' '+t[18]],[31,s.extra]].map(([i,v])=><div key={i} className="heat"><span>{t[i]}</span><b>{v}</b></div>)}
    </section><Planner w={w} t={t} city={city}/></div>
    {['demo','coordinator'].includes(w.member.role) && <section className="panel"><h2>{t[30]}</h2><Pledges workspace={w} send={send} busy={busy}/></section>}
  </div>;
}
