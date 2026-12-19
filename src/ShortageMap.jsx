import {useEffect,useMemo,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';
import {ITEMS,PRIORITIES} from '../server/domain.mjs';
import {groupShortages} from './shortages.mjs';
import {Button,Select} from './ui.jsx';

const labels={
  en:['Shortage map','All priorities','Urgent','High','Normal','Mapped','Without location','Pending verification','Fit all','Street tiles unavailable. Counts still work.','Show streets via OpenStreetMap (shares map area)','Add a public area center when editing a request to place it here.','Held','Fewer','More','Approximate locations · Counts include items awaiting receipt.'],
  hi:['ज़रूरत का नक्शा','सभी प्राथमिकताएँ','तत्काल','उच्च','सामान्य','नक्शे पर','स्थान उपलब्ध नहीं','पुष्टि बाकी','सभी देखें','सड़कें उपलब्ध नहीं हैं। संख्या सही है।','OpenStreetMap पर सड़कें दिखाएँ (क्षेत्र साझा होगा)','अनुरोध बदलते समय सार्वजनिक क्षेत्र का केंद्र जोड़ें।','आरक्षित','कम','अधिक','अनुमानित स्थान · प्राप्ति तक सामान गिनती में शामिल है।'],
  bn:['চাহিদার মানচিত্র','সব অগ্রাধিকার','জরুরি','উচ্চ','সাধারণ','মানচিত্রে','অবস্থান নেই','যাচাই বাকি','সব দেখুন','রাস্তা দেখা যাচ্ছে না। সংখ্যা ঠিক আছে।','OpenStreetMap দিয়ে রাস্তা দেখান (এলাকা শেয়ার হবে)','অনুরোধ সম্পাদনার সময় এলাকার একটি প্রকাশ্য কেন্দ্র যোগ করুন।','সংরক্ষিত','কম','বেশি','আনুমানিক অবস্থান · প্রাপ্তি পর্যন্ত সামগ্রী গণনায় থাকে।']
};

function Geography({sites,active,choose,l,streets}) {
  const host=useRef(null), map=useRef(null), bounds=useRef(null);
  const [offline,setOffline]=useState(false);
  const fit=()=>map.current.fitBounds(bounds.current,{padding:[45,45],maxZoom:12,animate:false});
  useEffect(()=>{
    const m=map.current=L.map(host.current,{scrollWheelZoom:false,maxZoom:16});
    const observer=new ResizeObserver(()=>m.invalidateSize());
    observer.observe(host.current);
    return ()=>{observer.disconnect();m.remove()};
  },[]);
  useEffect(()=>{
    if(!streets)return;
    const layer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      referrerPolicy:'origin',
      attribution:'<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>'
    }).on('tileerror',()=>setOffline(true)).on('tileload',()=>setOffline(false)).addTo(map.current);
    return ()=>layer.remove();
  },[streets]);
  const extent=sites.map(s=>s.key).sort().join('|');
  useEffect(()=>{
    bounds.current=L.latLngBounds(sites.map(s=>s.point));
    fit();
  },[extent]);
  useEffect(()=>{
    const m=map.current;
    const group=L.layerGroup().addTo(m);
    L.heatLayer(sites.map(s=>[...s.point,s.total/sites[0].total]),{
      radius:46,blur:28,maxZoom:0,minOpacity:.35,gradient:{.2:'#ffe788',.5:'#ff993f',1:'#bd2145'}
    }).addTo(group);
    for(const s of sites){
      const icon=L.divIcon({className:'need-pin'+(s.key===active?' selected':''),iconSize:[36,36],html:String(s.total)});
      const pin=L.marker(s.point,{icon,title:s.rows[0].area+' · '+s.total,riseOnHover:true})
        .on('click',()=>choose(s.key)).addTo(group);
      pin.getElement().setAttribute('aria-label',pin.options.title);
    }
    return ()=>group.remove();
  },[sites,active]);
  useEffect(()=>{
    const selected=sites.find(s=>s.key===active);
    if(selected) map.current.panTo(selected.point,{animate:false});
  },[active]);
  return <div>
    <div ref={host} className="need-map" aria-label={l[0]}/>
    <div className="field-row"><Button onClick={fit}>{l[8]}</Button>{l[13]} <span className="heat-scale"/> {l[14]}</div>
    {offline && <small>{l[9]}</small>}
  </div>;
}

export default function ShortageMap({requests,demo,lang,t,item,setItem,items=ITEMS}){
  const l=labels[lang]||labels.en;
  const [priority,filter]=useState(''),[active,choose]=useState(''),[streets,show]=useState(demo);
  const {sites,mapped,stale,missing,unmapped}=useMemo(()=>groupShortages(requests,item,priority),[requests,item,priority]);
  const list=useRef(null);
  useEffect(()=>{
    const row=list.current?.querySelector('[aria-expanded=true]');
    if(row)list.current.scrollTop=row.offsetTop;
  },[active]);
  const detail=r=><div className="need-detail" key={r.id}>
    <b>{r.name}</b> · {r.area} · {l[2+PRIORITIES.indexOf(r.priority)]} {r.size}
    <br/>{t[5]} {r.outstanding} · {l[12]} {r.reserved} · {t[4]} {r.delivered}
    {r.neededBy && <div>{new Date(r.neededBy).toLocaleString(lang+'-IN')}</div>}
  </div>;
  return <section className="panel shortages">
    <div className="field-row"><h2>{l[0]}</h2>
      <Select aria-label="Item category" value={item} onChange={e=>{choose('');setItem(e.target.value)}}>{items.map((name)=><option key={name} value={name}>{ITEMS.includes(name)?t[19+ITEMS.indexOf(name)]:name}</option>)}</Select>
      <Select aria-label={l[1]} value={priority} onChange={e=>{choose('');filter(e.target.value)}}>
        {['',...PRIORITIES].map((p,i)=><option key={p} value={p}>{l[i+1]}</option>)}
      </Select>
    </div>
    <p aria-live="polite"><b>{l[5]} {mapped}</b> · {l[6]} {unmapped} · {l[7]} {stale}</p>
    {sites.length>0 && <>
      <div className="map-grid">
        <Geography {...{sites,active,choose,l,streets}}/>
        <div className="need-list" ref={list}>{sites.map(s=><div key={s.key}>
          <button type="button" aria-expanded={s.key===active} onClick={()=>choose(active===s.key?'':s.key)}>
            {[...new Set(s.rows.map(r=>r.area))].join(' / ')} <b>{s.total}</b>
          </button>
          {s.key===active && s.rows.map(detail)}
        </div>)}</div>
      </div>
      <small>{l[15]}</small>
      {!streets && <Button onClick={()=>show(true)}>{l[10]}</Button>}
    </>}
    {!!missing.length && <details><summary>{l[6]} · {unmapped}</summary>{missing.map(detail)}</details>}
    {(missing.length>0||!sites.length) && <small>{l[11]}</small>}
  </section>;
}
