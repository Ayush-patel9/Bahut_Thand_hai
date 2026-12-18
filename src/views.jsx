import { useState } from 'react';
import {
  ArrowDownToLine, ArrowRight, Building2, Check, CircleCheck, ClipboardList, FlaskConical,
  HeartHandshake, History, Layers3, MapPin, Package, Pencil, Plus, RefreshCw, Search, Snowflake,
  Sparkles, Truck,
} from 'lucide-react';
import { Button, Empty, IconBox, ItemIcon, Pill, Priority, Select, statusColors, statusNames, TextButton, Timestamp } from './ui.jsx';

const itemTypes = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
const displayNumber = (value) => new Intl.NumberFormat('en-IN').format(value);

export function Dashboard({ workspace, go, open }) {
  const { stock, requests, pickups, activity } = workspace;
  const available = stock.reduce((total, entry) => total + entry.available, 0);
  const openRequests = requests.filter((entry) => entry.remaining > 0);
  const active = pickups.filter((entry) => entry.status === 'claimed' || entry.status === 'in_transit');
  const delivered = requests.reduce((total, entry) => total + entry.delivered, 0);
  const unclaimed = openRequests.reduce((total, entry) => total + entry.remaining, 0);
  const points = new Set(stock.map((entry) => JSON.stringify([entry.name, entry.area]))).size;
  const isDemo = workspace.mode === 'demo';

  const jumpToMatches = () => {
    const section = document.getElementById('matches');
    section?.scrollIntoView({ block: 'center' });
    section?.focus({ preventScroll: true });
  };

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-art" aria-hidden="true" />
        <div className="hero-content">
          <div className="hero-context"><Snowflake size={15} /> Winter relief{isDemo && <> <span /> Delhi NCR</>}</div>
          <h1 id="hero-title">Warmth, where<br className="hero-break" /> it’s needed.</h1>
          <p>Match winter donations to shelters and get every bundle to the people counting on it.</p>
          <Button variant="primary" trailing={ArrowRight} onClick={jumpToMatches}>Find a match</Button>
        </div>
      </section>

      <section className="stats" aria-label="Winter drive totals">
        <Stat title="Available items" value={available} detail={`Across ${points} collection ${points === 1 ? 'point' : 'points'}`} icon={Package} />
        <Stat title="Open requests" value={openRequests.length} detail={`${displayNumber(unclaimed)} items still needed`} icon={ClipboardList} tone="peach" />
        <Stat title="Active pickups" value={active.length} detail={`${active.filter((entry) => entry.status === 'in_transit').length} en route to shelters`} icon={Truck} tone="blue" />
        <Stat title="Items delivered" value={delivered} detail={`Across ${new Set(requests.filter((entry) => entry.delivered).map((entry) => JSON.stringify([entry.name, entry.area]))).size} shelters`} icon={CircleCheck} tone="mint" />
      </section>

      <div className="overview-grid">
        <Matches workspace={workspace} open={open} />
        <section className="panel requests-panel" aria-labelledby="needs-title">
          <div className="section-head">
            <div><h2 id="needs-title">Shelter needs</h2><p>Coverage by request</p></div>
            <TextButton onClick={() => go('requests')}>View all</TextButton>
          </div>
          {requests.length
            ? <div className="needs-list">{requests.slice(0, 4).map((entry) => <NeedRow key={entry.id} entry={entry} />)}</div>
            : <Empty title="No shelter requests yet" description="Add a request to track how much has been covered." action={<Button icon={Plus} onClick={() => open({ kind: 'request' })}>Add request</Button>} />}
          {requests.length > 0 && <div className="coverage-key"><span><i /> Delivered</span><span><i /> Reserved</span></div>}
        </section>
      </div>

      <section className="panel activity-panel" aria-labelledby="recent-title">
        <div className="section-head">
          <div><h2 id="recent-title">Recent activity</h2><p>Changes across this workspace</p></div>
          <TextButton onClick={() => go('activity')}>View history</TextButton>
        </div>
        <ActivityRows entries={activity.slice(0, 4)} />
      </section>
    </>
  );
}

function Stat({ title, value, detail, icon, tone }) {
  return (
    <article className="stat-card">
      <div className="stat-top"><IconBox icon={icon} tone={tone} /><span>{title}</span></div>
      <strong>{displayNumber(value)}</strong>
      <p>{detail}</p>
    </article>
  );
}

function Matches({ workspace, open }) {
  const [filter, setFilter] = useState('All items');
  const stockById = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requestsById = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const rows = workspace.matches
    .map((match) => ({ ...match, source: stockById.get(match.stockId), request: requestsById.get(match.requestId) }))
    .filter((match) => filter === 'All items' || match.request.item === filter);
  const raceMatch = workspace.matches
    .map((match) => ({ ...match, source: stockById.get(match.stockId), request: requestsById.get(match.requestId) }))
    .find((match) => match.quantity === Math.min(match.source.available, match.request.remaining));

  return (
    <section className="panel matches-panel" id="matches" tabIndex={-1} aria-labelledby="matches-title">
      <div className="section-head">
        <div><h2 id="matches-title"><Sparkles size={19} aria-hidden="true" /> Smart matches</h2><p>Stock matched to shelters by priority and locality.</p></div>
        <Select aria-label="Filter matches by item" value={filter} onChange={(event) => setFilter(event.target.value)}>
          {['All items', ...itemTypes].map((item) => <option key={item}>{item}</option>)}
        </Select>
      </div>
      {rows.length > 0 ? (
        <div className="match-list">
          {rows.map((row) => {
            const key = `${row.stockId}-${row.requestId}`;
            return (
              <article className="match-row" key={key}>
                <ItemIcon item={row.request.item} />
                <div className="match-content">
                  <div className="match-title"><strong>{row.quantity} {row.request.item.toLowerCase()}</strong><Priority priority={row.request.priority} /></div>
                  <div className="match-route"><span>{row.source.name}</span><ArrowRight size={13} aria-hidden="true" /><span>{row.request.name}</span></div>
                  <div className="match-note">{row.sameArea ? <><MapPin size={12} aria-hidden="true" /> Same locality</> : 'Different localities'}<span aria-hidden="true">·</span>{row.quantity === row.request.remaining ? 'Covers remaining need' : 'Partial coverage'}</div>
                </div>
                <Button className="claim-button" aria-label={`Claim ${row.quantity} ${row.request.item.toLowerCase()} for ${row.request.name}`} onClick={() => open({ kind: 'claim', match: row })}>Claim<ArrowRight size={14} /></Button>
              </article>
            );
          })}
        </div>
      ) : <Empty title="No available matches" description="Matches appear when unclaimed stock and shelter needs overlap." />}
      {workspace.mode === 'demo' && raceMatch && (
        <footer className="match-footer">
          <span><FlaskConical size={16} aria-hidden="true" /> Two volunteers, one bundle</span>
          <TextButton onClick={() => open({ kind: 'race', match: raceMatch })}>Try claim race</TextButton>
        </footer>
      )}
    </section>
  );
}

function NeedRow({ entry }) {
  const progress = entry.quantity || 1;
  return (
    <article className="need-row">
      <div className="need-top"><strong>{entry.name}</strong><Priority priority={entry.priority} /></div>
      <div className="need-details"><span>{entry.item} <span className="inline-dot">·</span> {entry.area}</span><span>{entry.remaining > 0 ? `${entry.remaining} still needed` : 'Covered'}</span></div>
      <div className="progress" role="img" aria-label={`${entry.delivered} delivered, ${entry.reserved} reserved, ${entry.remaining} still needed`}>
        <span style={{ width: `${100 * entry.delivered / progress}%` }} />
        <span style={{ width: `${100 * entry.reserved / progress}%` }} />
      </div>
    </article>
  );
}

const registry = {
  stock: { title: 'Collection points', description: 'Track winter donations and see how much stock is still available.', action: 'Add stock', modal: 'stock', empty: 'No stock recorded' },
  requests: { title: 'Shelter requests', description: 'Record what shelters need and track how each request is being covered.', action: 'Add request', modal: 'request', empty: 'No shelter requests' },
  pickups: { title: 'Pickups', description: 'Follow reserved bundles from collection through delivery.', empty: 'No pickups yet' },
};

export function Registry({ workspace, type, open, go, busy, perform, exportPickups }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All statuses');
  const info = registry[type];
  const stockById = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requestsById = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const entries = workspace[type].filter((entry) => {
    const values = type === 'pickups'
      ? [entry.volunteer, stockById.get(entry.stockId).name, requestsById.get(entry.requestId).name, requestsById.get(entry.requestId).item]
      : [entry.name, entry.area, entry.item];
    const matchesSearch = values.some((value) => value.toLowerCase().includes(search.trim().toLowerCase()));
    return matchesSearch && (type !== 'pickups' || filter === 'All statuses' || entry.status === filter);
  });
  return (
    <>
      <div className="view-heading">
        <div><h1>{info.title}</h1><p>{info.description}</p></div>
        {info.action
          ? <Button variant="primary" icon={Plus} onClick={() => open({ kind: info.modal })}>{info.action}</Button>
          : <Button icon={ArrowDownToLine} onClick={exportPickups} disabled={!workspace.pickups.length}>Export CSV</Button>}
      </div>
      <section className="panel records-panel" aria-label={info.title}>
        <div className="records-toolbar">
          <label className="search"><Search size={17} aria-hidden="true" /><input aria-label={`Search ${info.title.toLowerCase()}`} type="search" placeholder="Search by name or item…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          {type === 'pickups' && <Select aria-label="Filter pickups by status" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option>All statuses</option>
            {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>}
          <span className="record-count">{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
        </div>
        {entries.length ? (
          <ul className="records-list">
            {entries.map((entry) => type === 'pickups'
              ? <PickupRow key={entry.id} entry={entry} source={stockById.get(entry.stockId)} request={requestsById.get(entry.requestId)} busy={busy} perform={perform} />
              : <RecordRow key={entry.id} type={type} entry={entry} onEdit={() => open({ kind: info.modal, entry })} />)}
          </ul>
        ) : <Empty title={search || filter !== 'All statuses' ? 'No matching entries' : info.empty}
          description={search || filter !== 'All statuses' ? 'Try another search or filter.' : type === 'pickups' ? 'Claim a match to schedule your first pickup.' : info.description}
          action={type === 'pickups' && !workspace.pickups.length ? <Button onClick={() => go('overview')} trailing={ArrowRight}>See matches</Button> : null} />}
      </section>
    </>
  );
}

function RecordRow({ entry, type, onEdit }) {
  return (
    <li className="record-row">
      <ItemIcon item={entry.item} />
      <div className="record-main"><strong>{entry.name}</strong><span><MapPin size={13} /> {entry.area} <span className="inline-dot">·</span> {entry.item}</span></div>
      {type === 'requests' && <Priority priority={entry.priority} />}
      <div className="record-quantity">
        <strong>{type === 'stock' ? entry.available : entry.remaining} {type === 'stock' ? 'available' : 'still needed'}</strong>
        <span>{type === 'stock' ? `${entry.quantity} received` : `${entry.delivered} delivered · ${entry.reserved} reserved · ${entry.quantity} requested`}</span>
      </div>
      <Button icon={Pencil} aria-label={`Edit ${entry.item.toLowerCase()} for ${entry.name}`} onClick={onEdit}>Edit</Button>
    </li>
  );
}

function PickupRow({ entry, source, request, busy, perform }) {
  return (
    <li className="record-row pickup-row">
      <ItemIcon item={request.item} />
      <div className="record-main">
        <strong>{entry.quantity} {request.item.toLowerCase()} <span className="inline-dot">·</span> {entry.volunteer}</strong>
        <span>{source.name} <ArrowRight size={13} /> {request.name}</span>
      </div>
      <Pill tone={statusColors[entry.status]} dot>{statusNames[entry.status]}</Pill>
      <div className="pickup-actions">
        {entry.status === 'claimed' && <>
          <Button variant="quiet" disabled={busy} onClick={() => perform('release', entry)}>Release</Button>
          <Button icon={Truck} disabled={busy} onClick={() => perform('collect', entry)}>Mark collected</Button>
        </>}
        {entry.status === 'in_transit' && <Button icon={Check} disabled={busy} onClick={() => perform('deliver', entry)}>Mark delivered</Button>}
        {(entry.status === 'released' || entry.status === 'delivered') && <Timestamp at={entry.updatedAt} />}
      </div>
    </li>
  );
}

const activityIcons = {
  'add-stock': [Package, 'purple'], 'edit-stock': [Pencil, 'purple'],
  'add-request': [Building2, 'peach'], 'edit-request': [ClipboardList, 'peach'],
  claim: [HeartHandshake, 'purple'], collect: [Truck, 'blue'], deliver: [Check, 'mint'], release: [RefreshCw, 'neutral'],
};

function ActivityRows({ entries }) {
  if (!entries.length) return <Empty title="No updates yet" description="New stock, shelter requests and pickup updates will appear here." />;
  return (
    <ul className="activity-list">
      {entries.map((entry) => {
        const [icon, tone] = activityIcons[entry.kind] ?? [History, 'neutral'];
        return <li key={entry.id}><IconBox icon={icon} tone={tone} size={17} /><span>{entry.message}</span><Timestamp at={entry.at} /></li>;
      })}
    </ul>
  );
}

export function Activity({ workspace }) {
  return (
    <>
      <div className="view-heading"><div><h1>Activity</h1><p>Stock, request and pickup changes in this workspace.</p></div></div>
      <section className="panel activity-panel" aria-label="Activity log"><ActivityRows entries={workspace.activity} /></section>
    </>
  );
}
