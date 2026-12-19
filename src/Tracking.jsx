import {useEffect,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {Button} from './ui.jsx';
import {formatNumber,getLanguage,msg,t,tm} from './i18n.mjs';
import {ageLabel,destination,proposedStops,roadSeconds} from './routing.mjs';

const POLL_MS = 15000;
const SEND_MS = 20000;
const RETRY_MS = 5000;
const GEO_OPTIONS = {enableHighAccuracy:true,maximumAge:10000,timeout:20000};

async function call(id,method,body) {
  const key = sessionStorage.getItem('access-'+id);
  const response = await fetch(`/api/workspaces/${encodeURIComponent(id)}/location`,{
    method,signal:AbortSignal.timeout(10000),
    ...(body && body.state!=='sharing' && {keepalive:true}),
    headers:{'content-type':'application/json',...(key&&{authorization:'Bearer '+key})},
    ...(body&&{body:JSON.stringify(body)}),
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(Error(data.error || msg('Location service unavailable.')),{status:response.status});
  return data;
}

// Volunteer side: explicit consent, one latest fix, pause and stop at any time. Nothing is sent until sharing starts.
export function ShareLocation({id,trips}) {
  const [phase,setPhase] = useState('off'); // off | sharing | paused
  const [agreed,agree] = useState(false);
  const [message,setMessage] = useState('');
  const watch = useRef(null), last = useRef(0);
  const pending = useRef(null), sending = useRef(false), alive = useRef(true);
  const active = trips.length>0;

  function halt() {
    if (watch.current!==null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }
  useEffect(()=>{
    if (!active && phase!=='off') {
      halt(); pending.current = null; setPhase('off'); agree(false);
      setMessage(msg('Trip finished. Location sharing stopped.'));
    }
  },[active,phase]);

  async function flush() {
    const next = pending.current;
    if (!next || sending.current || (!alive.current && next.body.state==='sharing')) return;
    if (next.fixAt && Date.now()-next.fixAt>SEND_MS) {
      pending.current = null;
      return;
    }
    sending.current = true;
    try {
      await call(id,'POST',next.body);
      if (pending.current === next) {
        pending.current = null;
        if (alive.current) setMessage(next.done);
      }
    } catch(e) {
      if (pending.current === next && alive.current) {
        const retry = !e.status || e.status >= 500;
        if (!retry) pending.current = null;
        setMessage(retry?msg('Location update pending. It will retry when connected.'):e.message);
      }
    } finally {
      sending.current = false;
      // A pause or stop queued during a location write takes precedence over any later fix.
      if (pending.current && pending.current!==next) void flush();
    }
  }
  function post(body,done,fixAt) {
    pending.current = {body,done,fixAt};
    void flush();
  }
  function capture(position, source) {
    // A callback queued before pausing or stopping may still fire.
    if (watch.current!==source || Date.now()-last.current<SEND_MS) return;
    last.current = Date.now();
    const {latitude,longitude,accuracy} = position.coords;
    post({state:'sharing',consent:true,lat:latitude,lon:longitude,accuracy},msg('Sharing your location with coordinators.'),position.timestamp);
  }
  function refresh() {
    const source = watch.current;
    if (source!==null && Date.now()-last.current>=SEND_MS) {
      navigator.geolocation.getCurrentPosition(position=>capture(position,source),()=>{},GEO_OPTIONS);
    }
  }
  useEffect(()=>{
    alive.current = true;
    const retry = () => { void flush(); };
    const connected = () => { retry(); refresh(); };
    const retryTimer = setInterval(retry,RETRY_MS);
    const refreshTimer = setInterval(refresh,SEND_MS);
    window.addEventListener('online',connected);
    return ()=>{
      alive.current = false;
      const shouldStop = watch.current!==null || Boolean(pending.current);
      halt();
      pending.current = shouldStop ? {body:{state:'stopped'}} : null;
      void flush();
      clearInterval(retryTimer);
      clearInterval(refreshTimer);
      window.removeEventListener('online',connected);
    };
  },[id]);
  function start() {
    if (!('geolocation' in navigator)) {setMessage(msg('This browser cannot share a location.'));return;}
    halt();
    last.current = 0;
    setMessage(msg('Waiting for your location…'));
    const source = navigator.geolocation.watchPosition(position=>capture(position,source),error=>{
      if (watch.current!==source) return;
      if (error.code===1) {
        halt();setPhase('off');agree(false);
        const message = msg('Location permission was denied. Sharing stopped.');
        setMessage(message);
        if (last.current) post({state:'stopped'},message);
      } else {
        setMessage(msg('Your location is unavailable right now. Waiting for a new fix.'));
      }
    },GEO_OPTIONS);
    watch.current = source;
    setPhase('sharing');
  }
  function pause() {
    halt();last.current=0;setPhase('paused');
    post({state:'paused'},msg('Paused. Coordinators see no position.'));
  }
  function stop() {
    halt();last.current=0;setPhase('off');agree(false);
    post({state:'stopped'},msg('Stopped. Your last position was deleted.'));
  }
  if (!active) return null;
  return <div className="field-record share-location">
    <b>{t("Share my live location")}</b>
    <p>{t("Optional. Coordinators see your latest position only while a trip is active, to estimate arrival and plan reroutes. No history is kept, and it is deleted when you stop or finish the trip.")}</p>
    {phase==='off' && <>
      <label className="confirm"><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/> {t("I agree to share my location with this drive’s coordinators during my active trip.")}</label>
      <Button disabled={!agreed} onClick={start}>{t("Start sharing")}</Button>
    </>}
    {phase==='sharing' && <><span role="status">{t("● Sharing")}</span> <Button onClick={pause}>{t("Pause")}</Button> <Button onClick={stop}>{t("Stop sharing")}</Button></>}
    {phase==='paused' && <><span role="status">{t("Ⅱ Paused")}</span> <Button onClick={start}>{t("Resume")}</Button> <Button onClick={stop}>{t("Stop sharing")}</Button></>}
    <p role="status" aria-live="polite">{tm(message)}</p>
  </div>;
}

function Estimate({row,w,pickup,checkedAt}) {
  const [estimate,set] = useState(null);
  const here = row.lat===undefined?null:[row.lat,row.lon];
  const target = destination(w,pickup);
  const proposal = pickup.proposal;
  const revisedStops = proposal?proposedStops(w,proposal):[];
  const key = JSON.stringify([here,target?.mapPoint,revisedStops.map(s=>s?.mapPoint)]);
  useEffect(()=>{
    let live = true;
    set(null);
    if (!here||row.stale) return;
    (async()=>{
      const out = {key};
      if (target?.mapPoint) out.current = await roadSeconds([here,target.mapPoint]);
      if (proposal && revisedStops.length && revisedStops.every(s=>s?.mapPoint))
        out.revised = await roadSeconds([here,...revisedStops.map(s=>s.mapPoint)]);
      if (live) set(out);
    })();
    return ()=>{live=false};
  },[key,row.stale]);
  if (row.state!=='sharing') return null;
  if (row.stale) return <small>{t("Position is out of date. Estimates are paused until the volunteer’s phone reports again.")}</small>;
  const current = estimate?.key === key ? estimate : null;
  const deadline = pickup.status === 'claimed' ? pickup.pickupBy : pickup.status === 'in_transit' ? target?.neededBy : null;
  const late = current?.current && deadline && Date.parse(checkedAt) + current.current.seconds * 1000 > Date.parse(deadline);
  const show = (label,e) => e && <div>{t(e.source==='straight'?'{label}: about {minutes} min (straight-line estimate, road service unavailable)':'{label}: about {minutes} min by road',{label,minutes:Math.max(1,Math.round(e.seconds/60))})}</div>;
  return <>
    {!target?.mapPoint && <small>{target?.name ? t('Add a map location to {name} to estimate arrival.',{name:target.name}) : t('Add a map location to the destination to estimate arrival.')}</small>}
    {show(target?.name ? t('To {name}',{name:target.name}) : t('To destination'),current?.current)}
    {late && <span className="stale-flag">{pickup.status === 'claimed' ? t('Estimated to miss the pickup cutoff') : t('Estimated to miss the shelter deadline')}</span>}
    {proposal && (revisedStops.length > 0 && revisedStops.every(s=>s?.mapPoint)
      ? show(t('Revised route'),current?.revised)
      : <small>{t("Add map locations to every revised stop to compare routes.")}</small>)}
  </>;
}

function TripMap({markers}) {
  const host = useRef(null), map = useRef(null), layer = useRef(null);
  const fitted = useRef(false);
  function fit() {
    if (layer.current?.getLayers().length) map.current.fitBounds(layer.current.getBounds(), {padding:[30,30],maxZoom:14,animate:false});
  }
  useEffect(() => {
    const instance = map.current = L.map(host.current,{scrollWheelZoom:false,maxZoom:17,zoomControl:false,attributionControl:false}).setView([0,0],2);
    L.control.zoom({zoomInTitle:t('Zoom in'),zoomOutTitle:t('Zoom out')}).addTo(instance);
    L.control.attribution({prefix:'<a href="https://leafletjs.com">Leaflet</a>'}).addTo(instance);
    layer.current = L.featureGroup().addTo(instance);
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(host.current);
    return () => { observer.disconnect(); instance.remove(); fitted.current = false; };
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    for (const {point,label,symbol} of markers) {
      const caption = document.createElement('span');
      caption.textContent = label;
      const icon = L.divIcon({className:'trip-pin',iconSize:[28,28],html:symbol});
      const marker = L.marker(point,{icon,title:label,alt:label}).bindTooltip(caption).addTo(layer.current);
      marker.getElement().setAttribute('aria-label',label);
    }
    if (!fitted.current) { fit(); fitted.current = true; }
  }, [markers]);
  return <>
    <div ref={host} className="need-map travel-map" role="region" aria-label={t('Live trip map')} />
    <div className="field-row"><Button onClick={fit}>{t("Fit trip markers")}</Button><small>{t("V Volunteer · P Pickup · S Shelter · R Revised stop")}</small></div>
  </>;
}

// Coordinator side: latest known position of each volunteer on an active trip.
export function LiveTrips({id,workspace:w}) {
  const [data,setData] = useState(null);
  const [error,setError] = useState('');
  useEffect(()=>{
    let live = true, timer;
    async function poll() {
      try {
        const next = await call(id,'GET');
        if (live) {setData(next);setError('');}
      } catch(e) {
        if (live) {
          setError(e);
          if ([401,403,404].includes(e.status)) setData(null);
        }
      }
      if (live) timer = setTimeout(poll,POLL_MS);
    }
    poll();
    return ()=>{live=false;clearTimeout(timer)};
  },[id,w.version]);
  if (!data && !error) return null;
  const rows = (data?.locations ?? []).map(row=>{
    const ageSeconds = row.at ? Math.max(row.ageSeconds,Math.floor((Date.now()-Date.parse(row.at))/1000)) : null;
    const state = ageSeconds > 900 ? 'off' : row.state;
    return {
      ...row, state, ageSeconds,
      stale: state === 'sharing' && (row.stale || Boolean(error) || ageSeconds > data.staleAfterSeconds),
      trips: w.pickups.filter(p=>row.pickupIds.includes(p.id) && ['claimed','in_transit','return_due'].includes(p.status)),
    };
  }).filter(row=>row.trips.length);
  const markers = new Map();
  for (const row of rows) {
    if (row.state === 'sharing' && row.lat !== undefined) markers.set(row.actor, {
      point:[row.lat,row.lon],label:t(row.stale?'{name} (last known position)':'{name} (volunteer)',{name:row.volunteer}),symbol:'V',
    });
    for (const pickup of row.trips) {
      const stock = w.stock.find(s=>s.id===pickup.stockId);
      const shelter = w.requests.find(r=>r.id===pickup.requestId);
      if (stock?.mapPoint) markers.set('P'+stock.id,{point:stock.mapPoint,label:t('Pickup: {name}',{name:stock.name}),symbol:'P'});
      if (shelter?.mapPoint) markers.set('S'+shelter.id,{point:shelter.mapPoint,label:t('Shelter: {name}',{name:shelter.name}),symbol:'S'});
      for (const stop of proposedStops(w,pickup.proposal)) {
        if (stop?.mapPoint && stop.id !== stock?.id && stop.id !== shelter?.id) markers.set('R'+stop.id,
          {point:stop.mapPoint,label:t('Revised stop: {name}',{name:stop.name}),symbol:'R'});
      }
    }
  }
  return <section className="panel live-trips"><h2>{t("Live volunteers")}</h2>
    {error && <p role="alert">{tm(error.message)}</p>}
    {!rows.length && !error && <p>{t("No volunteer is on an active trip.")}</p>}
    {markers.size > 0 && <TripMap key={getLanguage()} markers={[...markers.values()]} />}
    {rows.map(row=><div className="field-record" key={row.actor}>
      <b>{row.volunteer}</b> · {{sharing:row.stale?t('Out of date'):t('Sharing'),paused:t('Paused'),off:t('Not sharing')}[row.state]}
      {row.at && row.state!=='off' && ` · ${t('updated {age}',{age:ageLabel(row.ageSeconds)})}`}
      {row.stale && <span className="stale-flag"> {t("⚠ stale")}</span>}
      {row.state==='sharing' && !row.stale && <div>{t('Near {lat}, {lon}',{lat:formatNumber(row.lat,{minimumFractionDigits:3,maximumFractionDigits:3}),lon:formatNumber(row.lon,{minimumFractionDigits:3,maximumFractionDigits:3})})}{row.accuracy!==undefined && ` · ±${formatNumber(row.accuracy)} m`}</div>}
      {row.trips.map(pickup=><Estimate key={pickup.id} row={row} w={w} pickup={pickup} checkedAt={data.checkedAt}/>)}
    </div>)}
  </section>;
}
