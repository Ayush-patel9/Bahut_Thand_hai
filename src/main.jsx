import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight, Building2, ChevronDown, ChevronRight, ClipboardList, Database, Heart, History,
  LayoutGrid, Link2, Menu, Package, Plus, Snowflake, Truck, X,
} from 'lucide-react';
import '@fontsource-variable/manrope';
import './styles.css';
import { Activity, Dashboard, Registry } from './views.jsx';
import { ClaimDialog, EntryDialog, HandoffDialog, RaceDialog, WorkspaceDialog } from './modals.jsx';
import { Button, ErrorMessage, IconBox, Toast } from './ui.jsx';

const pages = [
  { id: 'overview', title: 'Overview', icon: LayoutGrid },
  { id: 'stock', title: 'Collection points', icon: Package },
  { id: 'requests', title: 'Shelter requests', icon: Building2 },
  { id: 'pickups', title: 'Pickups', icon: Truck },
  { id: 'activity', title: 'Activity', icon: History },
];

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(path, body) {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.workspace) {
    throw new ApiError(data.error || 'WarmRoute could not connect. Try again in a moment.', response.status);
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

function useWorkspace() {
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState(null);

  async function load() {
    setLoadError(null);
    try {
      const id = currentId();
      if (id) {
        const { workspace } = await request(workspacePath(id));
        save(id, workspace);
      } else {
        const result = await request('/api/workspaces', { mode: 'demo' });
        save(result.id, result.workspace);
      }
    } catch (error) {
      setLoadError(error);
    }
  }

  function save(id, workspace) {
    setSession({ id, workspace });
    localStorage.setItem('warmroute-workspace', id);
    window.history.replaceState(null, '', `#workspace=${encodeURIComponent(id)}`);
  }

  function update(id, workspace) {
    setSession((current) => {
      if (current?.id !== id || workspace.version < current.workspace.version) return current;
      if (workspace.version === current.workspace.version && workspace.checkedAt < current.workspace.checkedAt) return current;
      return { id, workspace };
    });
  }

  async function refresh(id) {
    const data = await request(workspacePath(id));
    update(id, data.workspace);
  }

  useEffect(() => {
    load();
    window.addEventListener('hashchange', load);
    return () => window.removeEventListener('hashchange', load);
  }, []);

  useEffect(() => {
    if (!session?.id) return;
    const fetchLatest = () => {
      if (document.visibilityState === 'visible') refresh(session.id).catch(() => {});
    };
    const timer = window.setInterval(fetchLatest, 15_000);
    document.addEventListener('visibilitychange', fetchLatest);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', fetchLatest);
    };
  }, [session?.id]);

  return { session, loadError, load, save, update, refresh };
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
      'Received by shelter', 'Returned to collection point', 'Still to account for'],
    ...workspace.pickups.map((pickup) => {
      const destination = requests.get(pickup.requestId);
      return [pickup.status === 'open' ? '' : pickup.volunteer, destination.item, pickup.quantity, stock.get(pickup.stockId).name,
        destination.name, pickup.status, pickup.updatedAt, pickup.pickupBy, destination.neededBy,
        pickup.status === 'delivered' ? pickup.received ?? pickup.quantity : '', pickup.returned ?? 0, pickup.unaccounted];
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
  return <div className="brand"><span className="brand-mark"><Heart size={20} fill="none" strokeWidth={2.3} /><i /></span><strong>WarmRoute</strong></div>;
}

function Sidebar({ page, go, session, open, mobile, setMobile }) {
  const workspace = session?.workspace;
  return (
    <>
      {mobile && <button className="sidebar-overlay" aria-label="Close navigation" onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
        <div className="sidebar-top"><Brand /><button className="icon-button mobile-close" type="button" aria-label="Close navigation" onClick={() => setMobile(false)}><X size={20} /></button></div>
        <button className="workspace-picker" type="button" disabled={!workspace} onClick={() => open({ kind: 'workspace' })}>
          <IconBox icon={Snowflake} size={17} />
          <span><strong>Winter relief</strong><small>{workspace?.mode === 'empty' ? 'Shared workspace' : 'Demo workspace'}</small></span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <nav aria-label="Main navigation">
          <p>WORKSPACE</p>
          {pages.map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`nav-item ${id === page ? 'nav-active' : ''}`}
            aria-current={id === page ? 'page' : undefined} disabled={!workspace} onClick={() => go(id)}><Icon size={19} strokeWidth={1.8} aria-hidden="true" />{title}</button>)}
        </nav>
        {workspace && <div className="sidebar-bottom">
          <button className="storage-card" type="button" onClick={() => open({ kind: 'workspace' })}>
            <span className="storage-icon"><Database size={17} aria-hidden="true" /></span>
            <span><strong>{workspace.storage}</strong><small><i /> Workspace storage</small></span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </div>}
      </aside>
    </>
  );
}

function App() {
  const { session, loadError, load, save, update, refresh } = useWorkspace();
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

  function go(id) {
    setPage(id);
    setMobile(false);
    window.scrollTo(0, 0);
  }

  function open(value) {
    setDialogError('');
    setRaceResults(null);
    setMenu(false);
    setModal(value);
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
    return request(`${workspacePath(session.id)}/actions`, { ...command, id: crypto.randomUUID() });
  }

  async function submit(command, success, inDialog = true) {
    await act(async () => {
      try {
        const result = await sendCommand(command);
        update(session.id, result.workspace);
        if (inDialog) close();
        setToast({ message: success });
      } catch (error) {
        const stalePickup = error.status === 409 && ['claim', 'claim-reopened', 'deliver', 'return-items'].includes(command.type);
        if (error.status === 409) await refresh(session.id).catch(() => {});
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
            ? { type: 'claim-reopened', targetId: pickup.id }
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
      await refresh(session.id).catch(() => {});
      setRaceResults(results);
    });
  }

  function create(mode) {
    return act(async () => {
      try {
        const result = await request('/api/workspaces', { mode });
        save(result.id, result.workspace);
        close();
        go('overview');
        setToast({ message: mode === 'demo' ? 'New demo ready.' : 'Blank workspace created.' });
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
  const workspaceTitle = pages.find((item) => item.id === page).title;
  return (
    <>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        document.getElementById('main-content').focus();
      }}>Skip to content</a>
      <Sidebar page={page} go={go} session={session} open={open} mobile={mobile} setMobile={setMobile} />
      <div className="app-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="icon-button mobile-menu" type="button" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={21} /></button>
            <span>Workspace</span><ChevronRight size={14} aria-hidden="true" /><strong>{workspaceTitle}</strong>
          </div>
          {workspace && <div className="top-actions">
            {workspace.mode === 'demo' && <span className="demo-badge"><i /> Demo data</span>}
            <Button className="share-button" icon={Link2} onClick={() => open({ kind: 'workspace' })}>Share</Button>
            <div className="new-menu" ref={menuRef}>
              <Button icon={Plus} variant="primary" aria-expanded={menu} onClick={() => setMenu(!menu)}>New entry<ChevronDown size={14} aria-hidden="true" /></Button>
              {menu && <div className="dropdown">
                <button type="button" onClick={() => open({ kind: 'stock' })}><Package size={17} /> Log donation stock</button>
                <button type="button" onClick={() => open({ kind: 'request' })}><ClipboardList size={17} /> Add shelter request</button>
              </div>}
            </div>
          </div>}
        </header>
        <main id="main-content" className="content" tabIndex={-1}>
          {!workspace && <section className="panel loading-state" aria-live="polite">
            <IconBox icon={Snowflake} size={23} />
            <h1>{loadError ? 'Workspace unavailable' : 'Opening WarmRoute…'}</h1>
            <ErrorMessage message={loadError?.message} />
            {loadError && <div className="loading-actions"><Button onClick={load}>Try again</Button><Button variant="primary" disabled={busy} onClick={() => create('demo')}>Open a fresh demo</Button></div>}
          </section>}
          {workspace && page === 'overview' && <Dashboard workspace={workspace} go={go} open={open} />}
          {workspace && ['stock', 'requests', 'pickups'].includes(page) && (
            <Registry key={page} type={page} workspace={workspace} go={go} open={open} busy={busy}
              perform={(type, pickup) => submit({ type, targetId: pickup.id }, {
                release: 'Pickup released. Stock is available again.', collect: 'Pickup marked as collected.',
                reopen: 'Pickup reopened. The items are still set aside for the shelter.', 'free-items': 'Items returned to available stock.',
              }[type], false)}
              exportPickups={() => exportCsv(workspace)} />
          )}
          {workspace && page === 'activity' && <Activity workspace={workspace} />}
        </main>
      </div>
      {session && modal && (modal.kind === 'stock' || modal.kind === 'request') && <EntryDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'claim' && <ClaimDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && (modal?.kind === 'delivery' || modal?.kind === 'return') && <HandoffDialog modal={modal} onClose={close} submit={submit} busy={busy} error={dialogError} />}
      {session && modal?.kind === 'race' && <RaceDialog modal={modal} onClose={close} run={race} busy={busy} results={raceResults} error={dialogError} onPickups={() => { close(); go('pickups'); }} />}
      {session && modal?.kind === 'workspace' && <WorkspaceDialog url={window.location.href} onClose={close} create={create} busy={busy} error={dialogError} />}
      {toast && <Toast {...toast} onClose={() => setToast(null)} />}
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
