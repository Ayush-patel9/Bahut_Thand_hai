import {Dispatch,Alerts} from './Dispatch.jsx';
import { Notifications, useNotifications } from './Notifications.jsx';
import { InviteDialog, People, ReassignDialog, ShelterDialog, VolunteerDialog } from './Directory.jsx';
import { Passkey } from './Verify.jsx';
import { SupplyDialog,RevisionDialog, Load } from './drive.jsx';
import { Dialog, statusNames } from './ui.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight, Bell, Building2, ChartColumn, ChevronDown, ChevronRight, ClipboardList, Database, Heart, History,
  LayoutGrid, Link2, Menu, Package, Plus, ShieldAlert, Snowflake, Truck, Users, X,
} from 'lucide-react';
import '@fontsource-variable/anek-latin';
import '@fontsource-variable/anek-devanagari';
import '@fontsource-variable/anek-bangla';
import './styles.css';
import './statement.css';
import { Tonight } from './Tonight.jsx';
import { Passbook } from './Passbook.jsx';
import { RunCard } from './RunCard.jsx';
import { ReceiveCard } from './ReceiveCard.jsx';
import { Posters } from './Posters.jsx';
import { Dare } from './Dare.jsx';
import { placesFor, simpleDrive } from './features.mjs';
import { Activity, Dashboard, Registry } from './views.jsx';
import { CorrectionDialog, Incidents, ReportDialog, ResolveDialog } from './Incidents.jsx';
import { ImportDialog, ArchiveDialog, CatalogDialog } from './Records.jsx';
import { rememberDrive, forgetDrive, knownDrives, canOpen } from './drives.mjs';
import { Offer,ClaimDialog, EntryDialog, HandoffDialog, RaceDialog, WorkspaceDialog } from './modals.jsx';
import { Button, ErrorMessage, IconBox, Toast } from './ui.jsx';
import { msg, t, tn } from './i18n.mjs';
import { LanguageSwitcher, useLanguage } from './Language.jsx';
// Charts and exports load only when a coordinator opens Analytics, keeping them out of the field app's first download.
const Analytics = lazy(() => import('./Analytics.jsx'));

const pages = [
  { id: 'tonight', title: msg('Tonight'), icon: Snowflake },
  { id: 'runs', title: msg('Runs'), icon: Truck },
  { id: 'passbook', title: msg('Passbook'), icon: ClipboardList },
  { id: 'shelf', title: msg('Stock'), icon: Package },
  { id: 'posters', title: msg('Print a poster'), icon: ClipboardList },
  { id: 'run', title: msg('Run'), icon: Truck },
  { id: 'receive', title: msg('Receive'), icon: Building2 },
  { id: 'overview', title: msg('Overview'), icon: LayoutGrid },
  { id: 'stock', title: msg('Collection points'), icon: Package },
  { id: 'requests', title: msg('Shelter requests'), icon: Building2 },
  { id: 'pickups', title: msg('Pickups'), icon: Truck },
  { id: 'incidents', title: msg('Incidents'), icon: ShieldAlert },
  { id: 'analytics', title: msg('Analytics'), icon: ChartColumn },
  { id: 'dispatch', title: msg('Dispatch'), icon: Snowflake },
  { id: 'activity', title: msg('Activity'), icon: History },
  { id: 'people', title: msg('People & shelters'), icon: Users },
  { id: 'notifications', title: msg('Notifications'), icon: Bell },
];

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(path, body) {
  const id = path.split('?')[0].split('/')[3];
  const key = id && sessionStorage.getItem('access-'+id);
  const response = await fetch(path, {signal:AbortSignal.timeout(15000),
    headers: {'content-type':'application/json', ...(key && {authorization:'Bearer '+key})},
    ...(body && {method:'POST',body:JSON.stringify(body)}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !(data.workspace || data.unchanged)) {
    throw new ApiError(data.error || msg('WarmRoute could not connect. Try again in a moment.'), response.status);
  }
  return data;
}

function workspacePath(id) {
  return `/api/workspaces/${encodeURIComponent(id)}`;
}

function currentId() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return hash.get('workspace') || localStorage.getItem('warmroute-workspace');
}

function useWorkspace(landing) {
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const generation=useRef(0);
  // The drive this page shows right now, for the refresh timer.
  const shown=useRef(null);
  shown.current=session?.workspace ?? null;
  const [offline,setOffline]=useState(false);
  async function load() {
    const current=++generation.current;
    setSession(null);
    setLoadError(null);
    try {
      const query = new URLSearchParams(location.search);
      const fresh = query.get('new');
      const hash = new URLSearchParams(location.hash.slice(1));
      // A shared run or receive link opens straight on that card.
      if (hash.get('run')) landing.current = { page: 'run', focus: hash.get('run') };
      else if (hash.get('receive')) landing.current = { page: 'receive', focus: hash.get('receive') };
      const id = fresh ? null : currentId();
      if (id) {
        const key = new URLSearchParams(location.hash.slice(1)).get('key');
        if (key) {
          sessionStorage.removeItem('snapshot-'+id);
          sessionStorage.removeItem('pending-'+id);
          sessionStorage.setItem('access-'+id,key);
        }
        const { workspace } = await request(workspacePath(id));
        if(current===generation.current)save(id, workspace);
      } else {
        // A first visit (or ?new=story) opens the guided 20-blanket story; ?new=demo opens the bigger sample.
        const mode = ['story', 'demo', 'own', 'history', 'replay'].includes(fresh) ? fresh : 'story';
        const result = await request('/api/workspaces', { mode });
        if(current===generation.current)save(result.id, result.workspace);
      }
    } catch (error) {
      const id=currentId();
      if(current!==generation.current)return;
      const cached=id && !error.status && sessionStorage.getItem('snapshot-'+id);
      if(cached){
        setSession({id,workspace:JSON.parse(cached)});
        setOffline(true);
      }else setLoadError(error);
    }
  }

  useEffect(()=>{
    if(session)sessionStorage.setItem('snapshot-'+session.id,JSON.stringify(session.workspace));
  },[session]);

  function save(id, workspace) {
    setOffline(false);
    setSession({ id, workspace });
    localStorage.setItem('warmroute-workspace', id);
    rememberDrive(id, workspace);
    // The address keeps the drive and an open run or receive card (so a reload stays on it), never an access key.
    const hash = new URLSearchParams(location.hash.slice(1));
    const card = hash.get('workspace') === id && (hash.get('run') ? `&run=${encodeURIComponent(hash.get('run'))}` : hash.get('receive') ? `&receive=${encodeURIComponent(hash.get('receive'))}` : '');
    window.history.replaceState(null, '', `${location.pathname}#workspace=${encodeURIComponent(id)}${card || ''}`);
  }

  function update(id, workspace) {
    setSession((current) => {
      if (current?.id !== id || workspace.version < current.workspace.version) return current;
      if (workspace.version === current.workspace.version && workspace.checkedAt < current.workspace.checkedAt) return current;
      return { id, workspace };
    });
  }

  // known: the version this page shows. The server then answers { unchanged: true } when nothing changed since.
  async function refresh(id, known) {
    const current = generation.current;
    try {
      const data = await request(workspacePath(id) + (Number.isInteger(known) ? '?known=' + known : ''));
      if (current === generation.current) {
        setOffline(false);
        if (!data.unchanged) update(id, data.workspace);
      }
      return data.unchanged ? shown.current : data.workspace;
    } catch (error) {
      if (current !== generation.current) throw error;
      if ([401, 403, 404].includes(error.status)) {
        sessionStorage.removeItem('snapshot-'+id);
        sessionStorage.removeItem('pending-'+id);
        sessionStorage.removeItem('analytics-'+id);
        setSession(null);
        setLoadError(error);
      } else {
        setOffline(true);
      }
      throw error;
    }
  }

  useEffect(() => {
    load();
    // Remount the whole session so a pending command can never reopen its dialog in another drive.
    const switchDrive = () => window.location.reload();
    window.addEventListener('hashchange', switchDrive);
    return () => window.removeEventListener('hashchange', switchDrive);
  }, []);

  // Refresh: every 2 s while the drive changed in the last 10 minutes (a short "unchanged" answer when nothing did),
  // every 15 s when it is quiet, never while the page is hidden. After a failure the wait doubles, up to 30 s.
  useEffect(() => {
    if (!session?.id) return;
    const id = session.id;
    let timer, failures = 0, lastFull = Date.now(), stopped = false;
    const busy = () => Date.now() - Date.parse(shown.current?.updatedAt ?? 0) < 600_000;
    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState !== 'visible') return;
      const base = busy() ? 2_000 : 15_000;
      timer = window.setTimeout(fetchLatest, failures ? Math.min(30_000, base * 2 ** failures) : base);
    };
    async function fetchLatest() {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState !== 'visible') return;
      const full = Date.now() - lastFull >= 15_000;
      try {
        await refresh(id, full ? undefined : shown.current?.version);
        failures = 0;
        if (full) lastFull = Date.now();
      } catch { failures++; }
      schedule();
    }
    window.addEventListener("focus",fetchLatest);
    document.addEventListener('visibilitychange', fetchLatest);
    schedule();
    return () => {
      stopped = true;
      window.removeEventListener("focus",fetchLatest);
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', fetchLatest);
    };
  }, [session?.id]);

  return { session, loadError, load, save, update, refresh,offline };
}

function exportCsv(workspace) {
  function cell(value) {
    const raw = String(value ?? '');
    const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  const stock = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requests = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const rows = [
    ['Volunteer', 'Item', 'Quantity', 'Collection point', 'Shelter', 'Status', 'Updated at (UTC)', 'Pick up by (UTC)', 'Needed by (UTC)',
      'Received by shelter', 'Returned to collection point', 'Still to account for','Pickup ID','Change ID','Previous pickup ID','Original request ID','Leg','Display status','Jacket size','Receipt ID','Confirmed by shelter','Estimated arrival','Root pickup','Inspection result','Original received','Receipt corrections','Written off','Under incident review'],
    ...workspace.pickups.map((pickup) => {
      const destination = requests.get(pickup.requestId);
      const rev=pickup.revision;
      const back=rev?.leg==='back';
      const label=pickup.received<pickup.quantity ? pickup.received===0?'None received':'Partly delivered':statusNames[pickup.missed?'missed':pickup.status];
      return [pickup.status === 'open' ? '' : pickup.volunteer, destination.item, pickup.quantity, stock.get(pickup.stockId).name,
        back?"":destination.name, pickup.status, pickup.updatedAt, pickup.pickupBy, back?"":destination.neededBy,
        pickup.status === 'delivered' ? pickup.received ?? pickup.quantity : '', pickup.returned ?? 0, pickup.unaccounted,pickup.id,rev?.changeId,rev?.previousId,rev?.fromRequestId,rev?.leg,label,destination.size,pickup.receipt?.id,pickup.receipt?.verified,pickup.eta,rev?.rootId || pickup.id,pickup.receipt?.condition,
        pickup.status === 'delivered' ? pickup.receiptHistory?.[0]?.before.received ?? pickup.received ?? pickup.quantity : '',
        pickup.receiptRevision,pickup.writtenOff ?? 0,pickup.disputed];
    }),
  ];
  const address = URL.createObjectURL(new Blob(['\uFEFF', rows.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = address;
  anchor.download = 'warmroute-pickups.csv';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(address), 1_000);
}

function Brand() {
  return <div className="brand"><span className="brand-mark"><Heart size={20} fill="none" strokeWidth={2.3} /><i /></span><strong>{t("WarmRoute")}</strong></div>;
}

function Sidebar({ page, go, session, open, mobile, setMobile, unread }) {
  const workspace = session?.workspace;
  return (
    <>
      {mobile && <button className="sidebar-overlay" aria-label={t("Close navigation")} onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
        <div className="sidebar-top"><Brand /><button className="icon-button mobile-close" type="button" aria-label={t("Close navigation")} onClick={() => setMobile(false)}><X size={20} /></button></div>
        <button className="workspace-picker" type="button" disabled={!workspace} onClick={() => open({ kind: 'workspace' })}>
          <IconBox icon={Snowflake} size={17} />
          <span><strong>{workspace?.title ?? t('Winter relief')}</strong><small>{workspace?.mode === 'empty' ? t(workspace.member.role) : t('Demo workspace')}</small></span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <nav aria-label={t("Main navigation")}>
          <p>{t("WORKSPACE")}</p>
          {(() => { const places = placesFor(workspace); return [...places.main, ...places.more]; })().map((id) => pages.find((entry) => entry.id === id)).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`nav-item ${id === page ? 'nav-active' : ''}`}
            aria-current={id === page ? 'page' : undefined} disabled={!workspace} onClick={() => go(id)}><Icon size={19} strokeWidth={1.8} aria-hidden="true" />{t(title)}{id === 'notifications' && unread > 0 && <span className="nav-badge" aria-label={t('{count} unread', { count: unread })}>{unread}</span>}</button>)}
        </nav>
        {workspace && <div className="sidebar-bottom">
          <button className="storage-card" type="button" onClick={() => open({ kind: 'workspace' })}>
            <span className="storage-icon"><Database size={17} aria-hidden="true" /></span>
            <span><strong>{t(workspace.storage)}</strong><small><i /> {t("Workspace storage")}</small></span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </div>}
      </aside>
    </>
  );
}

// The guided story and open drives: four places along the top (along the bottom on a phone) and a short More list.
function Places({ page, go, workspace, open }) {
  const { main, more } = placesFor(workspace);
  const [menu, setMenu] = useState(false);
  const title = (id) => t(pages.find((entry) => entry.id === id).title);
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const close = (event) => { if (!ref.current?.contains(event.target)) setMenu(false); };
    const key = (event) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [menu]);
  return (
    <nav className="places" aria-label={t('Main navigation')}>
      {main.map((id) => <button key={id} type="button" className="place" aria-current={id === page || (id === 'runs' && page === 'run') ? 'page' : undefined} onClick={() => go(id)}>{title(id)}</button>)}
      <div className="more-menu" ref={ref}>
        <button type="button" className="place" aria-expanded={menu} aria-current={more.includes(page) ? 'page' : undefined} onClick={() => setMenu(!menu)}>{t('More…')}</button>
        {menu && <div className="dropdown more-dropdown">
          {more.map((id) => <button key={id} type="button" onClick={() => { setMenu(false); go(id); }}>{title(id)}</button>)}
          <button type="button" onClick={() => { setMenu(false); open({ kind: 'workspace' }); }}>{t('Other drives')}</button>
        </div>}
      </div>
    </nav>
  );
}

// Stock: what is on the shelf, and which shelters are asking.
function Shelf({ registry }) {
  const [tab, setTab] = useState('stock');
  return (
    <>
      <div className="tabs" role="tablist" aria-label={t('Stock')}>
        <button type="button" role="tab" className={tab === 'stock' ? 'tab tab-active' : 'tab'} aria-selected={tab === 'stock'} onClick={() => setTab('stock')}>{t('On the shelf')}</button>
        <button type="button" role="tab" className={tab === 'requests' ? 'tab tab-active' : 'tab'} aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>{t('Shelters asking')}</button>
      </div>
      <div role="tabpanel">{registry(tab)}</div>
    </>
  );
}

function timingKey(workspace) {
  return JSON.stringify(workspace.requests.map(r=>[r.id,r.overdue,r.planned]));
}

function App() {
  useLanguage();
  // The page to show once a drive has loaded (the sample history opens on Analytics, a run link on its card).
  const landing = useRef(null);
  const { session, loadError, load, save, update, refresh,offline } = useWorkspace(landing);
  const [pending,setPending]=useState(null);
  useEffect(()=>{setPending(JSON.parse(sessionStorage.getItem('pending-'+session?.id)||'null'));},[session?.id]);
  const [page, setPage] = useState('overview');
  const [modal, setModal] = useState(null);
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [toast, setToast] = useState(null);
  const [raceResults, setRaceResults] = useState(null);
  const menuRef = useRef(null);
  const inFlight = useRef(false);

  const [focus,setFocus]=useState(null);
  function go(id,selection=null) {
    setFocus(selection);
    setPage(id);
    // The drive in the address is always the current one (save() writes it); only the open card changes here.
    const drive = new URLSearchParams(location.hash.slice(1)).get('workspace');
    if (drive) {
      const card = id === 'run' && selection ? `&run=${encodeURIComponent(selection)}` : id === 'receive' && selection ? `&receive=${encodeURIComponent(selection)}` : '';
      window.history.replaceState(null, '', `${location.pathname}#workspace=${encodeURIComponent(drive)}${card}`);
    }
    setMobile(false);
    window.scrollTo(0, 0);
  }

  function open(value) {
    setDialogError('');
    setRaceResults(null);
    setMenu(false);
    setModal({planVersion:session.workspace.version,timing:timingKey(session.workspace),...value});
  }

  function close() {
    setModal(null);
  }

  async function act(callback) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setDialogError('');
    try {
      await callback();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function sendCommand(command) {
    return request(`${workspacePath(session.id)}/actions`, command.id ? command : {...command,id:crypto.randomUUID()});
  }

  // For the cards and the story: send one action, show the result, and hand it back (or the error) to the caller.
  async function perform(command) {
    const result = await sendCommand(command.id ? command : { ...command, id: crypto.randomUUID() });
    update(session.id, result.workspace);
    return result.workspace;
  }

  async function submit(command, success, inDialog = true) {
    const payload={id:crypto.randomUUID(),planVersion:modal?.planVersion ?? session.workspace.version,...command};
    const saved=state=>state?.activity.some(event=>event.id===payload.id) ||
      state?.pickups.some(p=>p.revision?.changeId===payload.id || p.id===payload.id);
    const finish=state=>{
      if(command.type==='deliver'){sessionStorage.removeItem('pending-'+session.id);setPending(null);}
      update(session.id,state);
      if(state.pickups.some(p=>p.revision?.changeId===payload.id)){
        go('pickups');
        open({kind:'handoff',changeId:payload.id});
      } else if(inDialog) close();
      setToast({message:success});
    };
    await act(async () => {
      try {
        if (command.type === 'revise-run' && !command.id) {
          const latest = await refresh(session.id);
          if (latest.version !== command.planVersion || timingKey(latest) !== modal.timing) {
            throw new ApiError(msg('Plan changed. Reopen the delivery to confirm current quantities.'),409);
          }
        }
        if(command.id){
          const state=await refresh(session.id);
          if(saved(state))return finish(state);
          if(command.type==='revise-run' && timingKey(state)!==modal.original.timing){
            throw new ApiError(msg('Plan changed. Review the pickup again.'),409);
          }
        }
        const result = await sendCommand(payload);
        finish(result.workspace);
      } catch (error) {
        if(!error.status || error.status>=500 || error.status===200){
          if(command.type==='deliver'){
            sessionStorage.setItem('pending-'+session.id,JSON.stringify(payload));
            setPending(payload);
          }
          const state=await refresh(session.id).catch(()=>null);
          if(saved(state))return finish(state);
          open({kind:'retry',payload,original:modal?.original??modal,success});
          return;
        }
        const stalePickup = error.status === 409 && ['claim', 'claim-reopened', 'deliver', 'return-items','revise-run','edit-request','edit-stock',
          'correct-receipt','report-incident','update-incident','resolve-incident'].includes(command.type);
        if (error.status === 409) {
          const fresh=await refresh(session.id).catch(()=>null);
          if(fresh && ['claim','claim-reopened'].includes(command.type)){
            open({...(modal.original??modal),kind:'offer',reason:error.message});
            return;
          }
        }
        if (stalePickup) close();
        if (inDialog && !stalePickup) setDialogError(error.message);
        else setToast({ message: error.message, error: true });
      }
    });
  }

  function race(pickupBy) {
    const { match, pickup, planVersion } = modal;
    return act(async () => {
      const results = await Promise.all(['Volunteer A', 'Volunteer B'].map(async (volunteer) => {
        try {
          const command = pickup
            ? { type: 'claim-reopened', targetId: pickup.id,planVersion }
            : { type: 'claim', stockId: match.stockId, requestId: match.requestId, quantity: match.quantity, planVersion };
          const result = await sendCommand({ ...command, volunteer, pickupBy });
          update(session.id, result.workspace);
          return { success: true };
        } catch (error) {
          return { success: false, status: error.status, message: error.message };
        }
      }));
      if (results.every((result) => result.status === 400)) {
        setDialogError(results[0].message);
        return;
      }
      try {
        await refresh(session.id);
        setRaceResults(results);
      } catch {
        setDialogError(msg('Refresh failed. Check Pickups before trying again.'));
        setRaceResults(results.map(r=>({...r,status:undefined})));
      }
    });
  }

  function create(mode) {
    return act(async () => {
      try {
        const result = await request('/api/workspaces', { mode });
        if(result.key) sessionStorage.setItem('access-'+result.id,result.key);
        landing.current = { page: mode === 'history' ? 'analytics' : ['story', 'own'].includes(mode) ? 'tonight' : 'overview' };
        save(result.id, result.workspace);
        close();
        go(landing.current.page);
        setToast({ message: mode === 'history' ? msg('Sample history ready. Its figures are synthetic.') : mode === 'own' ? msg('Your drive is ready. Anyone with this link can edit it.')
          : mode === 'story' ? msg('A fresh story is ready.') : mode !== 'empty' ? msg('New demo ready.') : msg('Blank workspace created.') });
      } catch (error) {
        if (session) setDialogError(error.message);
        else setToast({ message: error.message, error: true });
      }
    });
  }

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!menu) return;
    const onPointer = (event) => { if (!menuRef.current?.contains(event.target)) setMenu(false); };
    const onKey = (event) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const workspace = session?.workspace;
  const centre = useNotifications(session?.id, workspace);
  useEffect(()=>{
    // Wait for the drive: a run or receive link sets where to land while it loads.
    if(!session?.id)return;
    setModal(null);
    setToast(null);
    setPage(landing.current?.page ?? (simpleDrive(session?.workspace) ? 'tonight' : 'overview'));
    setFocus(landing.current?.focus ?? null);
    landing.current = null;
  },[session?.id]);
  useEffect(()=>{
    if(['revise','draft','preview'].includes(modal?.kind) && workspace && (modal.planVersion!==workspace.version || modal.timing!==timingKey(workspace)) && !busy){
      close();
      setToast({message:msg('Plan changed. Reopen the action to review current quantities.'),error:true});
    }
  },[workspace,modal,busy]);
  const workspaceTitle = t(pages.find((item) => item.id === page).title);
  const simple = simpleDrive(workspace);
  const registryPerform = (type, pickup, counted) => submit({ type, counted, targetId: pickup.id, proposalId:pickup.proposal?.id }, {
    'accept-plan':msg('Route approved.'), 'decline-plan':msg('Proposal withdrawn. Load stays with driver.'),
    release: msg('Pickup released. Stock is available again.'), collect: msg('Pickup marked as collected.'),
    reopen: msg('Pickup reopened. The items are still set aside for the shelter.'), 'free-items': msg('Items returned to available stock.'),
  }[type], false);
  const registry = (type) => <Registry runs={page === 'runs'} focus={focus} key={type+JSON.stringify(focus)} type={type} workspace={workspace} go={go} open={open} busy={busy}
    perform={registryPerform} exportPickups={() => exportCsv(workspace)} />;
  return (
    <>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        document.getElementById('main-content').focus();
      }}>{t("Skip to content")}</a>
      {!simple && <Sidebar page={page} go={go} session={session} open={open} mobile={mobile} setMobile={setMobile} unread={centre.data?.unread ?? 0} />}
      <div className={`app-shell ${simple ? 'app-simple' : ''}`}>
        <header className="topbar">
          {simple ? <div className="simple-brand"><Brand /></div> : <div className="breadcrumb">
            <button className="icon-button mobile-menu" type="button" aria-label={t("Open navigation")} onClick={() => setMobile(true)}><Menu size={21} /></button>
            <span>{t("Workspace")}</span><ChevronRight size={14} aria-hidden="true" /><strong>{workspaceTitle}</strong>
          </div>}
          {simple && <Places page={page} go={go} workspace={workspace} open={open} />}
          <LanguageSwitcher />
          {workspace && <div className="top-actions">
            {workspace.mode === 'demo' && <span className="demo-badge"><i /> {t("Demo data")}</span>}
            <Button aria-label={t("Refresh workspace")} onClick={()=>refresh(session.id).catch(e=>setToast({message:e.message,error:true}))}>↻</Button>
            <Button className="share-button"  icon={Link2} onClick={() => open({ kind: 'workspace' })}>{t("Share")}</Button>
            {['demo','coordinator'].includes(workspace.member.role) && <div className="new-menu" ref={menuRef}>
              <Button icon={Plus} variant="primary" aria-expanded={menu} onClick={() => setMenu(!menu)}>{t("New entry")}<ChevronDown size={14} aria-hidden="true" /></Button>
              {menu && <div className="dropdown">
                <button type="button" onClick={() => open({ kind: 'stock' })}><Package size={17} /> {t("Log donation stock")}</button>
                <button type="button" onClick={() => open({ kind: 'request' })}><ClipboardList size={17} /> {t("Add shelter request")}</button>
              </div>}
            </div>}
          </div>}
        </header>
        <main id="main-content" className="content" tabIndex={-1}>
          {workspace && pending && <div className="dispatch-warning"><span>{t("Receipt awaiting reconciliation. Check the current load before retrying.")}</span>
            <Button onClick={()=>submit(pending,msg('Receipt reconciled.'),false)}>{t("Retry receipt")}</Button>
            <Button onClick={()=>{sessionStorage.removeItem('pending-'+session.id);setPending(null)}}>{t("Discard draft")}</Button></div>}
          {workspace && offline && <ErrorMessage message={t("Refresh failed. Check your connection and refresh before acting.")}/>}
          {!workspace && <section className="panel loading-state" aria-live="polite">
            <IconBox icon={Snowflake} size={23} />
            <h1>{loadError ? t('Workspace unavailable') : t('Opening WarmRoute…')}</h1>
            <ErrorMessage message={loadError?.message} />{loadError?.status===403 && <Passkey id={currentId()}/> }
            {loadError && <div className="loading-actions"><Button onClick={load}>{t("Try again")}</Button><Button variant="primary" disabled={busy} onClick={() => create('demo')}>{t("Open a fresh demo")}</Button></div>}
          </section>}
          {workspace && page === 'overview' && <Dashboard key={session.id} workspace={workspace} go={go} open={open} />}
          {workspace && ['stock', 'requests', 'pickups'].includes(page) && registry(page)}
          {workspace && page === 'runs' && registry('pickups')}
          {simple && page === 'posters' && <Posters workspace={workspace} id={session.id} go={go} />}
          {workspace && page === 'shelf' && <Shelf registry={registry} />}
          {workspace && page === 'tonight' && <Tonight key={session.id} id={session.id} workspace={workspace} go={go} open={open} perform={perform} refresh={() => refresh(session.id)} busy={busy}
            startOwn={() => create('own')} openDare={() => open({ kind: 'dare' })} />}
          {workspace && page === 'passbook' && <Passbook key={session.id} id={session.id} workspace={workspace} go={go} />}
          {workspace && page === 'run' && <RunCard id={session.id} workspace={workspace} runId={focus} perform={perform} busy={busy} go={go} />}
          {workspace && page === 'receive' && <ReceiveCard workspace={workspace} requestId={focus} perform={perform} busy={busy} />}
          <Alerts workspace={workspace} id={session?.id}/>
          {workspace && page==='dispatch' && <Dispatch key={session.id} workspace={workspace} id={session.id} go={go} busy={busy} send={(c,msg)=>submit(c,msg,false)}/>}
          {workspace && page === 'incidents' && <Incidents workspace={workspace} open={open} busy={busy}
            investigate={(incident) => submit({ type: 'update-incident', targetId: incident.id, expectedStatus: incident.status, status: 'investigating' },
              msg('Report moved to investigating.'), false)}
            archive={(incident, archiving) => submit({ type: archiving ? 'archive-record' : 'restore-record', kind: 'incident', targetId: incident.id },
              archiving ? msg('Report archived.') : msg('Report restored.'), false)} />}
          {workspace && page === 'analytics' && ['coordinator', 'demo'].includes(workspace.member.role) && <Suspense fallback={<section className="panel loading-state" aria-live="polite"><h1>{t("Analytics")}</h1><p>{t("Loading charts…")}</p></section>}>
            <Analytics key={session.id} workspace={workspace} id={session.id} create={create} busy={busy} />
          </Suspense>}
          {workspace && page === 'activity' && <Activity workspace={workspace} />}
          {workspace && page === 'people' && workspace.directory?.volunteers && <People workspace={workspace} open={open} busy={busy} send={submit} />}
          {workspace && page === 'notifications' && centre.available && <Notifications centre={centre} go={go} />}
          {workspace?.commit && <footer className="release-info">{t(workspace.storage)} · <code>{workspace.commit}</code></footer>}
        </main>
      </div>
      {session && modal && (modal.kind === 'stock' || modal.kind === 'request') && <EntryDialog workspace={workspace} open={open} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'claim' && <ClaimDialog profile={workspace.directory?.profile} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && (modal?.kind === 'delivery' || modal?.kind === 'return') && <HandoffDialog privateDrive={workspace.member.role!=='demo'} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'correct' && <CorrectionDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'report' && <ReportDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'resolve' && <ResolveDialog workspace={workspace} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'shelter' && <ShelterDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'volunteer' && <VolunteerDialog id={session.id} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError}
        perform={async (command) => { const result = await sendCommand(command); update(session.id, result.workspace); }} />}
      {session && modal?.kind === 'invite' && <InviteDialog id={session.id} modal={modal} onClose={close}
        perform={async (command) => { const result = await sendCommand(command); update(session.id, result.workspace); }} />}
      {session && modal?.kind === 'import' && <ImportDialog workspace={workspace} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'archive' && <ArchiveDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'catalog' && <CatalogDialog workspace={workspace} onClose={close}
        perform={async (command) => { const result = await sendCommand(command); update(session.id, result.workspace); }} />}
      {session && modal?.kind === 'reassign' && <ReassignDialog workspace={workspace} modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'race' && <RaceDialog workspace={workspace} open={open} modal={modal} onClose={close} run={race} busy={busy} results={raceResults} error={dialogError} onPickups={() => { close(); go('pickups'); }} />}
      {session && modal?.kind === 'workspace' && <WorkspaceDialog workspace={workspace} invite={async(inviteRole,scope)=>{
        const key=crypto.randomUUID();
        const result=await sendCommand({type:'invite',inviteRole,scope,key});
        update(session.id,result.workspace);
        return location.href+'&key='+key;
      }} url={window.location.href} onClose={close} create={create} busy={busy} error={dialogError}
        drives={knownDrives()} currentId={session.id} canOpen={canOpen}
        onSwitch={(id) => { close(); window.history.replaceState(null, '', `#workspace=${encodeURIComponent(id)}`); localStorage.setItem('warmroute-workspace', id); go('overview'); load(); }}
        onForget={(id) => { forgetDrive(id); open({ kind: 'workspace' }); }}
        rename={async (title) => { const result = await sendCommand({ type: 'rename-workspace', title }); update(session.id, result.workspace); rememberDrive(session.id, result.workspace); }} />}
      {workspace && modal?.kind==='revise' && modal.planVersion===workspace.version && <RevisionDialog {...{modal,workspace,submit,busy}} onClose={close} error={dialogError}/>}
      {workspace && modal?.kind==='retry' && <Dialog title={t("Update status uncertain")} onClose={close} busy={busy}>
        <p>{t("The connection failed. Check the saved workspace and retry this exact update.")}</p>
        <ErrorMessage message={dialogError}/>
        <Button disabled={busy} onClick={()=>submit(modal.payload,modal.success)}>{t("Check and retry")}</Button>
      </Dialog>}
      {workspace && modal?.kind==='handoff' && <Dialog title={t("Delivery changed")} onClose={close}>
        <Load workspace={workspace} legs={workspace.pickups.filter(p=>p.revision?.changeId===modal.changeId)} copy/>
        <Button variant="primary" onClick={close}>{t("View pickups")}</Button>
      </Dialog>}
      {workspace && ['draft','preview'].includes(modal?.kind) && modal.planVersion===workspace.version &&
        <SupplyDialog workspace={workspace} modal={modal} onClose={close}/>}
      {workspace && modal?.kind==='offer' && <Dialog title={t("Check the updated plan")} description={modal.reason} onClose={close}>
        <Offer workspace={workspace} modal={modal} open={open}/>
      </Dialog>}
      {workspace && modal?.kind === 'dare' && <Dare onClose={close} go={go} url={window.location.href} />}
      {toast && <Toast {...toast} onClose={() => setToast(null)} />}
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
if(import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
