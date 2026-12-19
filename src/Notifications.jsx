import {useCallback,useEffect,useState} from 'react';
import {Button} from './ui.jsx';
import { dateTime, msg, t, tm } from './i18n.mjs';

const POLL_MS = 30000;

export function useNotifications(id,workspace) {
  const [data,setData] = useState(null);
  const [error,setError] = useState('');
  const available = Boolean(id && workspace && workspace.member.role!=='demo');
  const call = useCallback(async body=>{
    const key = sessionStorage.getItem('access-'+id);
    const response = await fetch(`/api/workspaces/${encodeURIComponent(id)}/notifications`,{
      method:body?'POST':'GET',signal:AbortSignal.timeout(10000),
      headers:{'content-type':'application/json',...(key&&{authorization:'Bearer '+key})},
      ...(body&&{body:JSON.stringify(body)}),
    });
    const out = await response.json().catch(()=>({}));
    if (!response.ok) throw Error(out.error||msg('Notifications are unavailable.'));
    setData(out.notifications);
    setError('');
    return out.notifications;
  },[id]);
  // Fetch again whenever the drive changes, since a change is what creates most alerts.
  useEffect(()=>{
    if (!available) {setData(null);return;}
    let live = true, timer;
    async function tick() {
      try {await call()} catch(e) {if (live) setError(e.message)}
      if (live) timer = setTimeout(tick,POLL_MS);
    }
    tick();
    return ()=>{live=false;clearTimeout(timer)};
  },[available,call,workspace?.version]);
  return {data,error,call,available};
}

function keyBytes(base64url) {
  const padded = base64url.replaceAll('-','+').replaceAll('_','/') + '='.repeat((4-base64url.length%4)%4);
  return Uint8Array.from(atob(padded),c=>c.charCodeAt(0));
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function PhoneAlerts({centre}) {
  const {data,call} = centre;
  const [device,setDevice] = useState(null); // null while checking
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  useEffect(()=>{
    if (!supported()) {setDevice(false);return;}
    navigator.serviceWorker.getRegistration().then(r=>r?.pushManager.getSubscription()).then(s=>setDevice(Boolean(s)),()=>setDevice(false));
  },[data?.push.devices]);
  async function run(task) {
    setBusy(true);setMessage('');
    try {await task()} catch(e) {setMessage(e.message||msg('That did not work.'))} finally {setBusy(false)}
  }
  const enable = ()=>run(async()=>{
    if (await Notification.requestPermission()!=='granted') throw Error(msg('Notifications are blocked for this site. Allow them in your browser settings to turn this on.'));
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription() ??
      await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(data.push.publicKey)});
    await call({op:'subscribe',subscription:subscription.toJSON()});
    setMessage(msg('Phone alerts are on for this device.'));
  });
  const disable = ()=>run(async()=>{
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await call({op:'unsubscribe',endpoint:subscription?.endpoint});
    await subscription?.unsubscribe();
    setDevice(false);
    setMessage(msg('Phone alerts are off for this device.'));
  });
  let body;
  if (data.push.mode==='off') body = <p>{t("This server is not set up for push messages. Alerts still appear here and while the app is open.")}</p>;
  else if (!supported()) body = <p>{t("This browser cannot receive push messages. Alerts still appear here.")}</p>;
  else if (permission==='denied') body = <p>{t("Notifications are blocked for this site. Allow them in your browser settings, then reload this page.")}</p>;
  else body = <>
    <p>{t("Get pickup reminders and changes on this device even when WarmRoute is closed. Messages carry a short summary only.")}</p>
    <div className="field-row">
      {device ? <Button disabled={busy} onClick={disable}>{t("Turn off on this device")}</Button> : <Button variant="primary" disabled={busy||device===null} onClick={enable}>{t("Turn on phone alerts")}</Button>}
      <Button disabled={busy} onClick={()=>run(()=>call({op:'test'}))}>{t("Send a test")}</Button>
    </div>
  </>;
  return <section className="panel"><h2>{t("Phone alerts")}</h2>{body}<p role="status" aria-live="polite">{tm(message)}</p></section>;
}

const when = at => dateTime(at,{dateStyle:'medium',timeStyle:'short'});

export function Notifications({centre,go}) {
  const {data,error,call} = centre;
  const [message,setMessage] = useState('');
  const [choices,setChoices] = useState({});
  async function run(body) {
    try {await call(body);setMessage('')} catch(e) {setMessage(e.message)}
  }
  // Show a preference as changed straight away, then keep whatever the server confirms.
  async function choose(key,value) {
    setChoices(c=>({...c,[key]:value}));
    await run({op:'prefs',prefs:{[key]:value}});
    setChoices(c=>{const {[key]:_,...rest}=c;return rest});
  }
  if (!data) return <section className="panel"><h1>{t("Notifications")}</h1>{error?<p role="alert">{tm(error)}</p>:<p>{t("Loading…")}</p>}</section>;
  const [read,unread] = [data.items.filter(i=>i.read),data.items.filter(i=>!i.read)];
  return <div className="notifications">
    <section className="panel">
      <div className="field-row"><h1>{t("Notifications")}</h1><b role="status" aria-live="polite">{data.unread ? t('{count} unread',{count:data.unread}) : t('All caught up')}</b>
        <Button disabled={!data.unread} onClick={()=>run({op:'read',all:true})}>{t("Mark all as read")}</Button>
        <Button disabled={!read.length} onClick={()=>run({op:'clear'})}>{t("Clear read")}</Button></div>
      {(error||message) && <p role="alert">{tm(message||error)}</p>}
      {!data.items.length && <p>{t("No notifications yet. Reminders and changes that concern you will show up here.")}</p>}
      <ul className="note-list">{[...unread,...read].map(item=><li key={item.id} className={item.read?'note read':'note unread'}>
        <div><b>{tm(item.title)}</b>{!item.read && <span className="note-dot" aria-label={t("Unread")}/>}
          <p>{tm(item.body)}</p><small>{when(item.at)} · {tm(data.categories.find(c=>c.key===item.category)?.label)}</small></div>
        <div className="note-actions">
          {item.pickupId && <Button onClick={()=>{run({op:'read',ids:[item.id]});go('pickups')}}>{t("Open pickups")}</Button>}
          <Button onClick={()=>run({op:item.read?'unread':'read',ids:[item.id]})}>{item.read?t('Mark unread'):t('Mark read')}</Button>
        </div>
      </li>)}</ul>
    </section>
    <section className="panel"><h2>{t("What to be told about")}</h2>
      <p>{t("Choose which alerts you receive. A muted type is not recorded and not sent.")}</p>
      {data.categories.map(c=><label key={c.key} className="confirm"><input type="checkbox" checked={choices[c.key] ?? c.enabled} onChange={e=>choose(c.key,e.target.checked)}/> {tm(c.label)}</label>)}
    </section>
    <PhoneAlerts centre={centre}/>
  </div>;
}
