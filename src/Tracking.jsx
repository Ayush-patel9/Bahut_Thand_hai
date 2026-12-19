import {useEffect,useRef,useState} from 'react';
import {Button} from './ui.jsx';
import {ageLabel,destination,proposedStops,roadSeconds} from './routing.mjs';

const POLL_MS = 15000;
const SEND_MS = 20000;

async function call(id,method,body) {
  const key = sessionStorage.getItem('access-'+id);
  const response = await fetch(`/api/workspaces/${encodeURIComponent(id)}/location`,{
    method,signal:AbortSignal.timeout(10000),
    headers:{'content-type':'application/json',...(key&&{authorization:'Bearer '+key})},
    ...(body&&{body:JSON.stringify(body)}),
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw Error(data.error || 'Location service unavailable.');
  return data;
}

// Volunteer side: explicit consent, one latest fix, pause and stop at any time. Nothing is sent until sharing starts.
export function ShareLocation({id,trips}) {
  const [phase,setPhase] = useState('off'); // off | sharing | paused
  const [agreed,agree] = useState(false);
  const [message,setMessage] = useState('');
  const watch = useRef(null), last = useRef(0), consented = useRef(false);
  const active = trips.length>0;

  function halt() {
    if (watch.current!==null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }
  useEffect(()=>halt,[]);
  useEffect(()=>{
    // The trip ended: the server has already removed the position, so only the local watch needs stopping.
    if (!active && phase!=='off') {halt();setPhase('off');setMessage('Trip finished. Location sharing stopped.');}
  },[active,phase]);

  async function post(body,done) {
    try {
      await call(id,'POST',body);
      if (done) setMessage(done);
    } catch(e) {setMessage(e.message)}
  }
  function start() {
    if (!('geolocation' in navigator)) {setMessage('This browser cannot share a location.');return;}
    halt();
    setMessage('Waiting for your location…');
    watch.current = navigator.geolocation.watchPosition(position=>{
      const now = Date.now();
      if (now-last.current<SEND_MS) return;
      last.current = now;
      const {latitude,longitude,accuracy} = position.coords;
      post({state:'sharing',consent:consented.current||undefined,lat:latitude,lon:longitude,accuracy},'Sharing your location with coordinators.');
      consented.current = false;
    },error=>{
      halt();setPhase('off');
      setMessage(error.code===1?'Location permission was denied. Nothing was shared.':'Your location is unavailable right now.');
    },{enableHighAccuracy:true,maximumAge:10000,timeout:20000});
    consented.current = true;
    setPhase('sharing');
  }
  function pause() {
    halt();last.current=0;setPhase('paused');
    post({state:'paused'},'Paused. Coordinators see no position.');
  }
  function stop() {
    halt();last.current=0;consented.current=false;setPhase('off');agree(false);
    post({state:'stopped'},'Stopped. Your last position was deleted.');
  }
  if (!active) return null;
  return <div className="field-record share-location">
    <b>Share my live location</b>
    <p>Optional. Coordinators see your latest position only while a trip is active, to estimate arrival and plan reroutes. No history is kept, and it is deleted when you stop or finish the trip.</p>
    {phase==='off' && <>
      <label className="confirm"><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/> I agree to share my location with this drive’s coordinators during my active trip.</label>
      <Button disabled={!agreed} onClick={start}>Start sharing</Button>
    </>}
    {phase==='sharing' && <><span role="status">● Sharing</span> <Button onClick={pause}>Pause</Button> <Button onClick={stop}>Stop sharing</Button></>}
    {phase==='paused' && <><span role="status">Ⅱ Paused</span> <Button onClick={start}>Resume</Button> <Button onClick={stop}>Stop sharing</Button></>}
    <p role="status" aria-live="polite">{message}</p>
  </div>;
}

function Estimate({row,w}) {
  const [estimate,set] = useState(null);
  const pickups = w.pickups.filter(p=>row.pickupIds.includes(p.id));
  const [pickup] = pickups;
  const here = row.lat===undefined?null:[row.lat,row.lon];
  const target = pickup && destination(w,pickup);
  const proposal = pickups.find(p=>p.proposal)?.proposal;
  const revisedStops = proposal?proposedStops(w,proposal):[];
  const key = JSON.stringify([here,target?.mapPoint,revisedStops.map(s=>s?.mapPoint)]);
  useEffect(()=>{
    let live = true;
    set(null);
    if (!here||row.stale) return;
    (async()=>{
      const out = {};
      if (target?.mapPoint) out.current = await roadSeconds([here,target.mapPoint]);
      if (proposal && revisedStops.length && revisedStops.every(s=>s?.mapPoint))
        out.revised = await roadSeconds([here,...revisedStops.map(s=>s.mapPoint)]);
      if (live) set(out);
    })();
    return ()=>{live=false};
  },[key,row.stale]);
  if (row.state!=='sharing') return null;
  if (row.stale) return <small>Position is out of date. Estimates are paused until the volunteer’s phone reports again.</small>;
  const show = (label,e) => e && <div>{label}: about {Math.max(1,Math.round(e.seconds/60))} min{e.source==='straight'?' (straight-line estimate, road service unavailable)':' by road'}</div>;
  return <>
    {!target?.mapPoint && <small>Add a map location to {target?.name||'the destination'} to estimate arrival.</small>}
    {show('To '+(target?.name||'destination'),estimate?.current)}
    {proposal && (revisedStops.every(s=>s?.mapPoint)
      ? show('Revised route',estimate?.revised)
      : <small>Add map locations to every revised stop to compare routes.</small>)}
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
      } catch(e) {if (live) setError(e.message)}
      if (live) timer = setTimeout(poll,POLL_MS);
    }
    poll();
    return ()=>{live=false;clearTimeout(timer)};
  },[id,w.version]);
  if (!data && !error) return null;
  const rows = data?.locations ?? [];
  return <section className="panel live-trips"><h2>Live volunteers</h2>
    {error && <p role="alert">{error}</p>}
    {!rows.length && !error && <p>No volunteer is on an active trip.</p>}
    {rows.map(row=><div className="field-record" key={row.actor}>
      <b>{row.volunteer}</b> · {{sharing:row.stale?'Out of date':'Sharing',paused:'Paused',off:'Not sharing'}[row.state]}
      {row.at && row.state!=='off' && ` · updated ${ageLabel(row.ageSeconds)}`}
      {row.stale && <span className="stale-flag"> ⚠ stale</span>}
      {row.state==='sharing' && !row.stale && <div>Near {row.lat.toFixed(3)}, {row.lon.toFixed(3)}{row.accuracy!==undefined && ` · ±${row.accuracy} m`}</div>}
      <Estimate row={row} w={w}/>
    </div>)}
  </section>;
}
