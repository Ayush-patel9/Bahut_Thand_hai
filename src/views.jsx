import {DriverCode} from './Verify.jsx';
import {Gap} from './Gap.jsx';
import { ReceiptHistory } from './Incidents.jsx';
import { Load, Needs } from './drive.jsx';
import { ImportHistory, exportRecords } from './Records.jsx';
import { useState } from 'react';
import {
  Archive, ArchiveRestore, ArrowDownToLine, ArrowRight, Building2, FileUp, Tags, Check, CircleAlert, CircleCheck, ClipboardList, FlaskConical,
  HeartHandshake, History, MapPin, Package, Pencil, Plus, RefreshCw, Search, Snowflake,
  Sparkles, Truck,
} from 'lucide-react';
import { Button, Empty, IconBox, ItemIcon, Pill, Priority, ScheduleTime, Select, statusColors, statusNames, TextButton, Timestamp } from './ui.jsx';

const displayNumber = (value) => new Intl.NumberFormat('en-IN').format(value);
const pickupStatus = (entry) => entry.missed ? 'missed' : entry.status;
const pickupNeedsAttention = (entry) => Boolean(entry.surplus || entry.proposal) || entry.missed || entry.status === 'open' || entry.unaccounted > 0;

export function Dashboard({ workspace, go, open }) {
  const [filter,setFilter]=useState("All items");
  const { stock, requests, pickups, activity } = workspace;
  const available = stock.reduce((total, entry) => total + entry.available, 0);
  const openRequests = requests.filter((entry) => entry.remaining > 0);
  const active = pickups.filter((entry) => entry.status === 'claimed' || entry.status === 'in_transit');
  const inTransit=active.filter(p=>p.status==='in_transit').length;
  const missed = pickups.filter((entry) => entry.missed).length;
  const reopened = pickups.filter((entry) => entry.status === 'open').length;
  const unaccounted = pickups.reduce((total, entry) => total + entry.unaccounted, 0);
  const openIncidents = (workspace.incidents ?? []).filter((entry) => entry.status !== 'resolved');
  const delivered = requests.reduce((total, entry) => total + entry.delivered, 0);
  const unclaimed = openRequests.reduce((total, entry) => total + entry.remaining, 0);
  const points = new Set(stock.filter((entry) => !entry.archived).map((entry) => JSON.stringify([entry.name, entry.area]))).size;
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
        <Stat title="Open requests" value={openRequests.length} detail={`${displayNumber(unclaimed)} items still to assign`} icon={ClipboardList} tone="peach" />
        <Stat title="Active pickup legs" value={active.length} detail={`${inTransit} delivery ${inTransit===1?'leg':'legs'} in transit`} icon={Truck} tone="blue" />
        <Stat title="Items delivered" value={delivered} detail={`Across ${new Set(requests.filter((entry) => entry.delivered).map((entry) => JSON.stringify([entry.name, entry.area]))).size} shelters`} icon={CircleCheck} tone="mint" />
      </section>

      {missed + reopened > 0 && <section className="pickup-alert" aria-label="Pickups that need attention">
        <IconBox icon={CircleAlert} tone="peach" />
        <p>{missed > 0 && <strong>{missed} {missed === 1 ? 'missed pickup' : 'missed pickups'}</strong>}
          {missed > 0 && reopened > 0 && <span aria-hidden="true"> · </span>}
          {reopened > 0 && <strong>{reopened} {reopened === 1 ? 'pickup needs a volunteer' : 'pickups need volunteers'}</strong>}
        </p>
        <TextButton onClick={() => go('pickups')}>View pickups</TextButton>
      </section>}
      {openIncidents.length > 0 && <section className="pickup-alert" aria-label="Open incident reports">
        <IconBox icon={CircleAlert} tone="peach" />
        <p><strong>{openIncidents.length} open incident {openIncidents.length === 1 ? 'report' : 'reports'}</strong>
          <span aria-hidden="true"> · </span>{openIncidents.reduce((sum, entry) => sum + entry.quantity, 0)} items under review</p>
        <TextButton onClick={() => go('incidents')}>View incidents</TextButton>
      </section>}
      {unaccounted > 0 && <section className="pickup-alert" aria-label="Items still to account for">
        <IconBox icon={Package} tone="peach" />
        <p><strong>{displayNumber(unaccounted)} {unaccounted === 1 ? 'item' : 'items'} still to account for</strong></p>
        <TextButton onClick={() => go('pickups')}>View pickups</TextButton>
      </section>}

      <Needs workspace={workspace} open={open} assign={item=>{setFilter(item);jumpToMatches()}} inspect={(item,task)=>go('pickups',{item,task})}/>
      <div className="overview-grid">
        <Matches filter={filter} setFilter={setFilter} workspace={workspace} open={open} />
        <section className="panel requests-panel" aria-labelledby="needs-title">
          <div className="section-head">
            <div><h2 id="needs-title">Shelter needs</h2></div>
            <TextButton onClick={() => go('requests')}>View all</TextButton>
          </div>
          {requests.length
            ? <div className="needs-list">{requests.slice(0, 4).map((entry) => <NeedRow key={entry.id} entry={entry} />)}</div>
            : <Empty title="No shelter requests yet" description="Add a request to track how much has been covered." action={<Button icon={Plus} onClick={() => open({ kind: 'request' })}>Add request</Button>} />}
          {requests.length > 0 && <div className="coverage-key"><span><i /> Delivered</span><span><i /> Reserved</span></div>}
        </section>
      </div>

      <Gap workspace={workspace} go={go}/>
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

function Matches({ workspace, open,filter,setFilter }) {
  const stockById = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requestsById = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const rows = workspace.matches.map((match) => ({ ...match, source: stockById.get(match.stockId), request: requestsById.get(match.requestId) }))
    .filter((match) => filter === 'All items' || match.request.item === filter);
  const [raceId,setRaceId]=useState("");
  const raceMatch=rows.find(r=>r.stockId+"-"+r.requestId===raceId)??rows.find(r=>r.quantity===40)??rows[0];
  const openMatch = (kind, match) => open({ kind, match, planVersion: workspace.version });

  return (
    <section className="panel matches-panel" id="matches" tabIndex={-1} aria-labelledby="matches-title">
      <div className="section-head">
        <div><h2 id="matches-title"><Sparkles size={19} aria-hidden="true" /> Delivery plan</h2><p>Higher priorities first, then the next deadline.</p></div>
        <Select aria-label="Filter matches by item" value={filter} onChange={(event) => setFilter(event.target.value)}>
          {['All items', ...workspace.catalog.items].map((item) => <option key={item}>{item}</option>)}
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
                  <div className="match-title"><strong>{row.quantity} {row.request.item.toLowerCase()} {row.request.size}</strong><Priority priority={row.request.priority} /></div>
                  <div className="match-route"><span>{row.source.name}</span><ArrowRight size={13} aria-hidden="true" /><span>{row.request.name}</span></div>
                  <div className="match-note">
                    <span>Est. {row.sameArea?15:35} min</span>{row.sameArea && <span><MapPin size={12} aria-hidden="true" /> Same area</span>}
                    {row.request.neededBy && <Deadline request={row.request} />}
                    {row.request.sharedShortage && <span>Limited stock shared by need</span>}
                  </div>
                </div>
                {['demo','volunteer'].includes(workspace.member.role) && <Button className="claim-button" aria-label={`Claim ${row.quantity} ${row.request.item.toLowerCase()} for ${row.request.name}`} onClick={() => openMatch('claim', row)}>Claim<ArrowRight size={14} /></Button>}
              </article>
            );
          })}
        </div>
      ) : <Empty title="No pickups to suggest" description="Pickups appear when available items match a shelter’s needs." />}
      {workspace.mode === 'demo' && raceMatch && (
        <footer className="match-footer">
          <span><FlaskConical size={16} aria-hidden="true" /> Two volunteers, one bundle</span>
          {rows.length>1 && <Select aria-label="Race for pickup" value={raceMatch.stockId+'-'+raceMatch.requestId} onChange={e=>setRaceId(e.target.value)}>
            {rows.map(r=><option key={r.stockId+'-'+r.requestId} value={r.stockId+'-'+r.requestId}>{r.quantity} · {r.request.name} · {r.source.name}</option>)}
          </Select>}
          <TextButton onClick={() => openMatch('race', raceMatch)}>Try two volunteers</TextButton>
        </footer>
      )}
    </section>
  );
}

function Deadline({ request }) {
  return <span className={request.overdue ? 'time-overdue' : undefined}>
    {request.overdue ? 'Was due' : 'Needed by'} <ScheduleTime at={request.neededBy} />
  </span>;
}

function RequestNotes({ entry }) {
  if (entry.stale) return <span className="time-overdue">Unconfirmed · edit and save to reconfirm</span>;
  const shortfall = entry.remaining - entry.planned;
  return <>
    {entry.excess>0 && <span className="time-overdue">{entry.excess} excess in transit · review pickups</span>}
    {entry.neededBy && <Deadline request={entry} />}
    {entry.neededBy && (entry.delivered > 0 || entry.overdue) && <span>{entry.deliveredOnTime} of {entry.quantity} delivered by the deadline</span>}
    {entry.needsVolunteer > 0 && <span className="time-overdue">{entry.needsVolunteer} items need a pickup</span>}
    {entry.planned>0 && <span>{entry.planned} ready to assign</span>}
    {shortfall > 0 && <span>{shortfall} still missing from the plan</span>}
  </>;
}

function NeedRow({ entry }) {
  const progress = entry.quantity || 1;
  return (
    <article className="need-row">
      <div className="need-top"><strong>{entry.name}</strong><Priority priority={entry.priority} /></div>
      <div className="need-details"><span>{entry.item} <span className="inline-dot">·</span> {entry.area}</span><span>{entry.remaining > 0 ? `${entry.remaining} to assign` : entry.reserved ? 'Set aside' : 'Complete'}</span></div>
      <div className="progress" role="img" aria-label={`${entry.delivered} delivered, ${entry.reserved} reserved, ${entry.remaining} still needed`}>
        <span style={{ width: `${100 * Math.min(progress,entry.delivered) / progress}%` }} />
        <span style={{ width: `${100 * Math.min(entry.reserved,Math.max(0,progress-entry.delivered)) / progress}%` }} />
      </div>
      <div className="request-notes"><RequestNotes entry={entry} /></div>
    </article>
  );
}

const registry = {
  stock: { title: 'Collection points', description: 'Track winter donations and see how much stock is still available.', action: 'Add stock', modal: 'stock', empty: 'No stock recorded' },
  requests: { title: 'Shelter requests', description: 'Record what shelters need and track how each request is being covered.', action: 'Add request', modal: 'request', empty: 'No shelter requests' },
  pickups: { title: 'Pickups', description: 'Follow reserved bundles from collection through delivery.', empty: 'No pickups yet' },
};

const SORTS = {
  stock: [['recent', 'Newest first'], ['name', 'Name'], ['area', 'Locality'], ['item', 'Item'], ['quantity', 'Most received'], ['available', 'Most available']],
  requests: [['recent', 'Priority and deadline'], ['name', 'Name'], ['area', 'Locality'], ['item', 'Item'], ['quantity', 'Most requested'], ['remaining', 'Most still to assign']],
};
const compareBy = {
  name: (a, b) => a.name.localeCompare(b.name), area: (a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name),
  item: (a, b) => a.item.localeCompare(b.item) || a.name.localeCompare(b.name),
  quantity: (a, b) => b.quantity - a.quantity, available: (a, b) => b.available - a.available, remaining: (a, b) => b.remaining - a.remaining,
};

export function Registry({ focus,workspace, type, open, go, busy, perform, exportPickups }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All statuses');
  const [sort, setSort] = useState('recent');
  const [itemFilter, setItemFilter] = useState('All items');
  const [priorityFilter, setPriorityFilter] = useState('All priorities');
  const [status, setStatus] = useState('active');
  const records = type !== 'pickups';
  const info = registry[type];
  const member=workspace.member;
  const manage=['coordinator','demo'].includes(member.role);
  const stockById = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requestsById = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const entries = workspace[type].filter((entry) => {
    if(focus && (stockById.get(entry.stockId)?.item!==focus.item ||
      (focus.task==='help'?!(entry.missed || entry.status==='open'):!entry.unaccounted)))return false;
    if (records) {
      if (status === 'active' && entry.archived) return false;
      if (status === 'archived' && !entry.archived) return false;
      if (itemFilter !== 'All items' && entry.item !== itemFilter) return false;
      if (type === 'requests' && priorityFilter !== 'All priorities' && entry.priority !== priorityFilter) return false;
    }
    const values = type === 'pickups'
      ? [entry.volunteer, stockById.get(entry.stockId).name, requestsById.get(entry.requestId).name, requestsById.get(entry.requestId).item]
      : [entry.name, entry.area, entry.item, entry.size ?? ''];
    const matchesSearch = values.some((value) => value.toLowerCase().includes(search.trim().toLowerCase()));
    return matchesSearch && (type !== 'pickups' || filter === 'All statuses' || pickupStatus(entry) === filter);
  });
  if (records && sort !== 'recent') entries.sort(compareBy[sort]);
  const narrowed = Boolean(search || filter !== 'All statuses' || (records && (itemFilter !== 'All items' || priorityFilter !== 'All priorities' || status !== 'active')));
  if (type === 'pickups') {
    const urgentGroups=new Set(entries.filter(p=>p.revision && pickupNeedsAttention(p)).map(p=>p.revision.changeId));
    const attention=p=>pickupNeedsAttention(p)||urgentGroups.has(p.revision?.changeId);
    entries.sort((a,b)=>Number(attention(b))-Number(attention(a)));
  }
  return (
    <>
      {focus && <div className="load">{focus.item} · {focus.task==='help'?'Volunteer needed':'Physical returns'} <Button onClick={()=>go('pickups')}>All pickups</Button> <Button onClick={()=>go('overview')}>Back to overview</Button></div>}
      <div className="view-heading">
        <div><h1>{info.title}</h1><p>{info.description}</p></div>
        {info.action
          ? manage && <div className="record-actions">
            <Button icon={FileUp} onClick={() => open({ kind: 'import', which: type })}>Import</Button>
            <Button icon={ArrowDownToLine} onClick={() => exportRecords(type, workspace)} disabled={!workspace[type].length}>Export CSV</Button>
            <Button icon={Tags} onClick={() => open({ kind: 'catalog' })}>Categories and sizes</Button>
            <Button variant="primary" icon={Plus} onClick={() => open({ kind: info.modal })}>{info.action}</Button>
          </div>
          : <Button icon={ArrowDownToLine} onClick={exportPickups} disabled={!workspace.pickups.length}>Export CSV</Button>}
      </div>
      {focus?.task==='returns' && workspace.stock.filter(s=>s.item===focus.item).map(s=>{
        const outstanding=workspace.pickups.filter(p=>p.stockId===s.id).reduce((sum,p)=>sum+p.unaccounted,0);
        return outstanding>0 && <p className="delta" key={s.id}>{s.name} · {s.area} · {outstanding} awaiting return from batch {s.id.slice(0,8)}</p>
      })}
      <section className="panel records-panel"  aria-label={info.title}>
        <div className="records-toolbar">
          <label className="search"><Search size={17} aria-hidden="true" /><input aria-label={`Search ${info.title.toLowerCase()}`} type="search" placeholder="Search by name or item…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          {records && <>
            <Select aria-label="Filter by item" value={itemFilter} onChange={(event) => setItemFilter(event.target.value)}>
              {['All items', ...workspace.catalog.items].map((name) => <option key={name}>{name}</option>)}
            </Select>
            {type === 'requests' && <Select aria-label="Filter by priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
              {['All priorities', 'Urgent', 'High', 'Normal'].map((name) => <option key={name}>{name}</option>)}
            </Select>}
            <Select aria-label="Show" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="active">Active</option><option value="archived">Archived</option><option value="all">Active and archived</option>
            </Select>
            <Select aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value)}>
              {SORTS[type].map(([value, label]) => <option key={value} value={value}>Sort: {label}</option>)}
            </Select>
          </>}
          {type === 'pickups' && <Select aria-label="Filter pickups by status" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option>All statuses</option>
            {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{value === 'delivered' ? 'Delivery recorded' : label}</option>)}
          </Select>}
          <span className="record-count">{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
        </div>
        {entries.length ? (
          <ul className="records-list">
            {entries.map((entry,index) => type === 'pickups'
              ? <PickupRow member={member} group={entry.revision && !entries.slice(0,index).some(p=>p.revision?.changeId===entry.revision.changeId) &&
                <Load workspace={workspace} legs={workspace.pickups.filter(p=>p.revision?.changeId===entry.revision.changeId)}/>} key={entry.id} entry={entry} source={stockById.get(entry.stockId)} request={requestsById.get(entry.requestId)}
                busy={busy} perform={perform} open={open} isDemo={workspace.mode === 'demo'} />
              : <RecordRow editable={manage || member.scope===entry.id} manage={manage} key={entry.id} type={type} entry={entry} onEdit={() => open({ kind: info.modal, entry })}
                  onArchive={() => open({ kind: 'archive', entry, recordKind: type === 'stock' ? 'stock' : 'request', restoring: entry.archived })} />)}
          </ul>
        ) : <Empty title={focus?'No matching pickups':narrowed ? 'No matching entries' : info.empty}
          description={focus?'Return to Overview to see current needs.':narrowed ? 'Try another search or filter.' : type === 'pickups' ? 'Claim a match to schedule your first pickup.' : info.description}
          action={type === 'pickups' && !workspace.pickups.length ? <Button onClick={() => go('overview')} trailing={ArrowRight}>See matches</Button> : null} />}
      </section>
      {records && manage && <ImportHistory workspace={workspace} kind={type} />}
    </>
  );
}

function RecordRow({ editable, manage, entry, type, onEdit, onArchive }) {
  return (
    <li className={`record-row ${entry.archived ? 'record-archived' : ''}`}>
      <ItemIcon item={entry.item} />
      <div className="record-main"><strong>{entry.name}</strong><span><MapPin size={13} /> {entry.area} <span className="inline-dot">·</span> {entry.item} {entry.size}</span></div>
      {entry.archived && <Pill tone="neutral">Archived</Pill>}
      {type === 'requests' && !entry.archived && <Priority priority={entry.priority} />}
      <div className="record-quantity">
        <strong>{type === 'stock' ? entry.available : entry.remaining} {type === 'stock' ? 'available' : 'to assign'}</strong>
        <span>{type === 'stock' ? `${entry.quantity} received` : `${entry.delivered} delivered · ${entry.reserved} reserved · ${entry.quantity} requested`}</span>
        {type === 'requests' && <RequestNotes entry={entry} />}
      </div>
      {editable && !entry.archived && <Button icon={Pencil} aria-label={`Edit ${entry.item.toLowerCase()} for ${entry.name}`} onClick={onEdit}>Edit</Button>}
      {manage && <Button icon={entry.archived ? ArchiveRestore : Archive} aria-label={`${entry.archived ? 'Restore' : 'Archive'} ${entry.name} ${entry.item.toLowerCase()}`} onClick={onArchive}>{entry.archived ? 'Restore' : 'Archive'}</Button>}
    </li>
  );
}

function PickupRow({ member,group, entry, source, request, busy, perform, open, isDemo }) {
  const status = pickupStatus(entry);
  const manage=isDemo || member.role==='coordinator';
  const driver=isDemo || (member.role==='volunteer' && member.actor===entry.owner);
  const receiver=isDemo || member.scope===entry.requestId;
  const back=entry.revision?.leg==='back';
  const match = { source, request, quantity: entry.quantity,back };
  const short = status === 'delivered' && entry.received < entry.quantity;
  return (
    <li>{group}<div className="record-row pickup-row">
      <ItemIcon item={request.item} />
      <div className="record-main">
        <strong>#{entry.id.slice(0,8)} · {entry.quantity} {request.item.toLowerCase()}{entry.status !== 'open' && <> <span className="inline-dot">·</span> {entry.volunteer}</>}</strong>
        <span>{back?'Return to '+source.name+' · Originally for '+request.name:<>{source.name} <ArrowRight size={13} /> {request.name}</>}</span>
        {entry.status === 'claimed' && entry.pickupBy && <span className={entry.missed ? 'time-overdue' : undefined}>
          {entry.missed ? 'Pickup was due' : 'Pick up by'} <ScheduleTime at={entry.pickupBy} />
        </span>}
        {!back && request.neededBy && entry.status !== 'released' && entry.status !== 'delivered' && <Deadline request={request} />}
        {short && <span>{entry.received} of {entry.quantity} received
          {entry.returned > 0 && <> <span className="inline-dot">·</span> {entry.returned} returned</>}
        </span>}
         {request.size && <span>{request.size}</span>}
        {entry.status==='in_transit' && entry.eta && <span>Estimated arrival <ScheduleTime at={entry.eta}/></span>}
        {entry.surplus>0 && <span className="time-overdue">{entry.surplus} surplus · keep with driver</span>}
        {entry.proposal && <span>{entry.proposal.preview} Awaiting driver approval.</span>}
        {entry.handoff && <DriverCode code={entry.handoff}/>}
        {entry.receipt?.verified && <span>Shelter confirmed · {entry.receipt.id.slice(0,8)}</span>}
        {entry.unaccounted > 0 && <span className="time-overdue">{entry.unaccounted} still to account for</span>}
        {entry.disputed > 0 && <span>{entry.disputed} under review in an incident report</span>}
        {entry.writtenOff > 0 && <span>{entry.writtenOff} written off</span>}
        {entry.receiptRevision > 0 && <details className="incident-history"><summary>Receipt corrected {entry.receiptRevision === 1 ? 'once' : entry.receiptRevision + ' times'}</summary><ReceiptHistory pickup={entry} /></details>}
      </div>
      <Pill tone={short ? 'peach' : statusColors[status]} dot>
        {short ? entry.received === 0 ? 'None received' : 'Partly delivered' : statusNames[status]}
      </Pill>
      <div className="pickup-actions">
        {entry.status === 'claimed' && (driver || manage) && <>
          {entry.missed
            ? <Button variant="primary" disabled={busy} onClick={() => perform('reopen', entry)}>Reopen pickup</Button>
            : <Button variant="quiet" disabled={busy} onClick={() => perform('release', entry)}>Release</Button>}
          {driver && <Button icon={Truck} disabled={busy} onClick={() => perform('collect', entry)}>Mark collected</Button>}
        </>}
        {entry.status === 'open' && <>
          <Button variant="quiet" disabled={busy} onClick={() => perform('free-items', entry)}>Return items to stock</Button>
          {isDemo && <Button disabled={busy} onClick={() => open({ kind: 'race', match, pickup: entry })}>Try two volunteers</Button>}
          <Button variant="primary" disabled={busy} onClick={() => open({ kind: 'claim', match, pickup: entry })}>Take over</Button>
        </>}
        {entry.proposal && driver && <Button variant="primary" disabled={busy} onClick={()=>perform('accept-plan',entry)}>Accept route</Button>}
        {entry.proposal && (driver || manage) && <Button disabled={busy} onClick={()=>perform('decline-plan',entry)}>Withdraw proposal</Button>}
        {entry.status==='in_transit' && manage && !entry.proposal && (isDemo || entry.surplus>0) && <Button disabled={busy} onClick={()=>open({kind:'revise',pickup:entry,total:entry.surplus?request.quantity:undefined})}>Change delivery</Button>}
        {receiver && !entry.proposal && entry.status === 'in_transit' && <Button icon={Check} disabled={busy} onClick={() => open({ kind: 'delivery', match, pickup: entry })}>{isDemo?'Record delivery':'Confirm receipt'}</Button>}
        {manage && entry.unaccounted - entry.disputed > 0 && <Button disabled={busy} onClick={() => open({ kind: 'return', match, pickup: entry })}>Record return</Button>}
        {manage && entry.status === 'delivered' && <Button disabled={busy} onClick={() => open({ kind: 'correct', match, pickup: entry })}>Correct receipt</Button>}
        {(manage || (entry.status === 'delivered' ? receiver : driver)) && entry.unaccounted - entry.disputed > 0 &&
          <Button disabled={busy} onClick={() => open({ kind: 'report', match, pickup: entry })}>Report a problem</Button>}
        {(entry.status === 'released' || entry.status === 'delivered') && <Timestamp at={entry.updatedAt} />}
      </div>
    </div></li>
  );
}

const activityIcons = {
  'revise-run':[Truck,'purple'],
  'add-stock': [Package, 'purple'], 'edit-stock': [Pencil, 'purple'],
  'add-request': [Building2, 'peach'], 'edit-request': [ClipboardList, 'peach'],
  'correct-receipt': [Pencil, 'peach'], 'report-incident': [CircleAlert, 'peach'], 'update-incident': [Search, 'purple'],
  'resolve-incident': [CircleCheck, 'mint'],
  claim: [HeartHandshake, 'purple'], collect: [Truck, 'blue'], deliver: [Check, 'mint'], release: [RefreshCw, 'neutral'],
  reopen: [RefreshCw, 'peach'], 'claim-reopened': [HeartHandshake, 'purple'], 'free-items': [Package, 'neutral'],
  'return-items': [Package, 'mint'],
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
