import {useEffect,useMemo,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';
import {ITEMS,PRIORITIES} from '../server/domain.mjs';
import {groupShortages} from './shortages.mjs';
import {Button,Select} from './ui.jsx';
import {dateTime,formatNumber,getLanguage,t} from './i18n.mjs';

function Geography({sites,active,choose,streets}) {
  const host=useRef(null), map=useRef(null), bounds=useRef(null);
  const [offline,setOffline]=useState(false);
  const fit=()=>map.current.fitBounds(bounds.current,{padding:[45,45],maxZoom:12,animate:false});
  useEffect(()=>{
    const m=map.current=L.map(host.current,{scrollWheelZoom:false,maxZoom:16,zoomControl:false,attributionControl:false});
    L.control.zoom({zoomInTitle:t('Zoom in'),zoomOutTitle:t('Zoom out')}).addTo(m);
    L.control.attribution({prefix:'<a href="https://leafletjs.com">Leaflet</a>'}).addTo(m);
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
      const icon=L.divIcon({className:'need-pin'+(s.key===active?' selected':''),iconSize:[36,36],html:formatNumber(s.total)});
      const pin=L.marker(s.point,{icon,title:t('{area} · {count} needed',{area:s.rows[0].area,count:s.total}),riseOnHover:true,alt:t('{area} · {count} needed',{area:s.rows[0].area,count:s.total})})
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
    <div ref={host} className="need-map" role="region" aria-label={t('Shortage map')} aria-describedby="map-text-alternative"/>
    <div className="field-row"><Button onClick={fit}>{t('Fit all')}</Button>{t('Fewer')} <span className="heat-scale" aria-hidden="true"/> {t('More')}</div>
    {offline && <small role="status">{t('Street tiles unavailable. Counts still work.')}</small>}
  </div>;
}

export default function ShortageMap({requests,demo,item,setItem,items=ITEMS}){
  const [priority,filter]=useState(''),[active,choose]=useState(''),[streets,show]=useState(demo);
  const {sites,mapped,stale,missing,unmapped}=useMemo(()=>groupShortages(requests,item,priority),[requests,item,priority]);
  const list=useRef(null);
  useEffect(()=>{
    const row=list.current?.querySelector('[aria-expanded=true]');
    if(row)list.current.scrollTop=row.offsetTop;
  },[active]);
  const detail=r=><div className="need-detail" key={r.id}>
    <b>{r.name}</b> · {r.area} · {t(r.priority)} {r.size && t(r.size)}
    <br/>{t('Open')} {formatNumber(r.outstanding)} · {t('Held')} {formatNumber(r.reserved)} · {t('Received')} {formatNumber(r.delivered)}
    {r.neededBy && <div>{dateTime(r.neededBy)}</div>}
  </div>;
  return <section className="panel shortages">
    <div className="field-row"><h2>{t('Shortage map')}</h2>
      <Select aria-label={t('Item category')} value={item} onChange={e=>{choose('');setItem(e.target.value)}}>{items.map((name)=><option key={name} value={name}>{t(name)}</option>)}</Select>
      <Select aria-label={t('All priorities')} value={priority} onChange={e=>{choose('');filter(e.target.value)}}>
        {['',...PRIORITIES].map((p)=><option key={p} value={p}>{p?t(p):t('All priorities')}</option>)}
      </Select>
    </div>
    <p aria-live="polite"><b>{t('Mapped')} {formatNumber(mapped)}</b> · {t('Without location')} {formatNumber(unmapped)} · {t('Pending verification')} {formatNumber(stale)}</p>
    {sites.length>0 && <>
      <div className="map-grid">
        <Geography key={getLanguage()} {...{sites,active,choose,streets}}/>
        <div className="need-list" id="map-text-alternative" role="group" aria-label={t('Shortages by locality, as a list')} ref={list}>{sites.map(s=><div key={s.key}>
          <button type="button" aria-expanded={s.key===active} onClick={()=>choose(active===s.key?'':s.key)}>
            {[...new Set(s.rows.map(r=>r.area))].join(' / ')} <b>{formatNumber(s.total)}</b>
          </button>
          {s.key===active && s.rows.map(detail)}
        </div>)}</div>
      </div>
      <small>{t('Approximate locations · Counts include items awaiting receipt.')}</small>
      {!streets && <Button onClick={()=>show(true)}>{t('Show streets via OpenStreetMap (shares map area)')}</Button>}
    </>}
    {!!missing.length && <details><summary>{t('Without location')} · {formatNumber(unmapped)}</summary>{missing.map(detail)}</details>}
    {(missing.length>0||!sites.length) && <small>{t('Add a public area center when editing a request to place it here.')}</small>}
  </section>;
}
