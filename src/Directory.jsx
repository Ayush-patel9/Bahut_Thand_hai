import { useMemo, useState } from 'react';
import { Button, Dialog, Empty, ErrorMessage, Pill, Select } from './ui.jsx';

export const TRANSPORT = ['On foot', 'Bicycle', 'Motorcycle', 'Car', 'Van', 'Truck'];
const pct = (value) => value === null || value === undefined ? '—' : value + '%';
const when = (at) => at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const statusNames = { claimed: 'Waiting for pickup', in_transit: 'On the way', return_due: 'Return due' };
const match = (text, query) => !query || text.toLowerCase().includes(query.trim().toLowerCase());

function Controls({ search, setSearch, label, children }) {
  return <div className="directory-controls" role="search">
    <label>Search<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={label} /></label>
    {children}
  </div>;
}
const Filter = ({ label, value, set, options }) => <label>{label}<Select value={value} onChange={(e) => set(e.target.value)}>
  {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</Select></label>;

function Shelters({ list, open, busy, send }) {
  const [search, setSearch] = useState(''), [status, setStatus] = useState('active'), [verified, setVerified] = useState('all'), [sort, setSort] = useState('name');
  const rows = useMemo(() => list.filter((s) => match(`${s.name} ${s.area}`, search) &&
      (status === 'all' || (status === 'active') === s.active) && (verified === 'all' || (verified === 'yes') === s.verified))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'fulfilment' ? (a.fulfilmentRate ?? 101) - (b.fulfilmentRate ?? 101)
      : sort === 'open' ? b.current - a.current : b.capacity - a.capacity), [list, search, status, verified, sort]);
  return <>
    <Controls search={search} setSearch={setSearch} label="Name or locality">
      <Filter label="Status" value={status} set={setStatus} options={[['active', 'Active'], ['inactive', 'Deactivated'], ['all', 'All']]} />
      <Filter label="Verification" value={verified} set={setVerified} options={[['all', 'Any'], ['yes', 'Verified'], ['no', 'Not verified']]} />
      <Filter label="Sort by" value={sort} set={setSort} options={[['name', 'Name'], ['fulfilment', 'Lowest fulfilment first'], ['open', 'Most open requests'], ['capacity', 'Largest capacity']]} />
    </Controls>
    <p aria-live="polite" className="directory-count">{rows.length} of {list.length} shelters</p>
    {!list.length && <Empty title="No shelters yet" description="Add the shelters you work with once, then pick them when you log a request." action={<Button variant="primary" onClick={() => open({ kind: 'shelter' })}>Add a shelter</Button>} />}
    <ul className="directory-list">{rows.map((s) => <li key={s.id} className={'directory-card' + (s.active ? '' : ' inactive')}>
      <div className="directory-head"><h3>{s.name}</h3>
        <Pill tone={s.verified ? 'mint' : 'peach'}>{s.verified ? 'Verified' : 'Not verified'}</Pill>
        {!s.active && <Pill tone="neutral">Deactivated</Pill>}</div>
      <p>{s.area} · capacity {s.capacity}{s.hours ? ` · open ${s.hours}` : ''}{s.mapPoint ? ' · location set' : ''}</p>
      <dl className="directory-stats">
        <div><dt>Open requests</dt><dd>{s.current}</dd></div><div><dt>Past requests</dt><dd>{s.past}</dd></div>
        <div><dt>Deliveries</dt><dd>{s.deliveries}</dd></div><div><dt>Fulfilment</dt><dd>{pct(s.fulfilmentRate)}</dd></div>
      </dl>
      {s.requests.length > 0 && <details><summary>Requests and delivery history ({s.requests.length})</summary>
        <ul>{s.requests.map((r) => <li key={r.id}>{r.item}{r.size ? ' ' + r.size : ''} · {r.delivered} of {r.quantity} delivered · {r.priority}{r.past ? ' · past' : ' · open'}</li>)}</ul></details>}
      <div className="directory-actions">
        <Button disabled={busy} onClick={() => open({ kind: 'shelter', entry: s })}>Edit {s.name}</Button>
        <Button disabled={busy} onClick={() => send({ type: 'set-shelter-active', targetId: s.id, active: !s.active }, s.active ? 'Shelter deactivated.' : 'Shelter reactivated.', false)}>
          {s.active ? 'Deactivate' : 'Reactivate'}<span className="sr-only"> {s.name}</span></Button>
      </div>
    </li>)}</ul>
  </>;
}

function Volunteers({ list, open, busy, send }) {
  const [search, setSearch] = useState(''), [status, setStatus] = useState('active'), [availability, setAvailability] = useState('all'), [transport, setTransport] = useState('all'), [sort, setSort] = useState('name');
  const rows = useMemo(() => list.filter((v) => match(`${v.name} ${v.transport ?? ''}`, search) &&
      (status === 'all' || (status === 'active') === v.active || (status === 'active' && v.assignments.length > 0)) && (transport === 'all' || v.transport === transport) &&
      (availability === 'all' || (availability === 'trip' ? v.assignments.length > 0 : availability === 'free' ? v.availability === 'available' && !v.assignments.length : v.availability === 'unavailable')))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'load' ? b.loadUnits - a.loadUnits
      : sort === 'trips' ? b.completedTrips - a.completedTrips : (b.onTimeRate ?? -1) - (a.onTimeRate ?? -1)), [list, search, status, availability, transport, sort]);
  return <>
    <Controls search={search} setSearch={setSearch} label="Name or transport">
      <Filter label="Status" value={status} set={setStatus} options={[['active', 'Active (and deactivated with live work)'], ['inactive', 'Deactivated'], ['all', 'All']]} />
      <Filter label="Availability" value={availability} set={setAvailability} options={[['all', 'Any'], ['free', 'Free now'], ['trip', 'On a trip'], ['off', 'Unavailable']]} />
      <Filter label="Transport" value={transport} set={setTransport} options={[['all', 'Any'], ...TRANSPORT.map((t) => [t, t])]} />
      <Filter label="Sort by" value={sort} set={setSort} options={[['name', 'Name'], ['load', 'Heaviest workload'], ['trips', 'Most completed trips'], ['ontime', 'Best on-time rate']]} />
    </Controls>
    <p aria-live="polite" className="directory-count">{rows.length} of {list.length} volunteers</p>
    {!list.length && <Empty title="No volunteers yet" description="Invite a volunteer with their vehicle and carrying capacity. They get a private link." action={<Button variant="primary" onClick={() => open({ kind: 'volunteer' })}>Invite a volunteer</Button>} />}
    <ul className="directory-list">{rows.map((v) => <li key={v.actor} className={'directory-card' + (v.active ? '' : ' inactive')}>
      <div className="directory-head"><h3>{v.name}</h3>
        {!v.active ? <Pill tone="neutral">Deactivated</Pill> : <Pill tone={v.availability === 'available' ? 'mint' : 'peach'}>{v.availability === 'available' ? (v.assignments.length ? 'On a trip' : 'Available') : 'Unavailable'}</Pill>}
        {!v.listed && <Pill tone="peach">No profile yet</Pill>}</div>
      <p>{v.transport ?? 'Transport not set'}{v.capacity ? ` · carries up to ${v.capacity}` : ''}{v.phone ? ` · ${v.phone}` : ''}</p>
      <dl className="directory-stats">
        <div><dt>Active assignments</dt><dd>{v.assignments.length}</dd></div><div><dt>Items in hand</dt><dd>{v.loadUnits}{v.capacity ? ` / ${v.capacity}` : ''}</dd></div>
        <div><dt>Completed trips</dt><dd>{v.completedTrips}</dd></div><div><dt>On time</dt><dd>{pct(v.onTimeRate)}</dd></div>
      </dl>
      {v.capacity > 0 && <div className="load-bar" role="img" aria-label={`${v.loadUnits} of ${v.capacity} items`}><span style={{ width: Math.min(100, 100 * v.loadUnits / v.capacity) + '%' }} /></div>}
      {v.assignments.map((a) => <div className="directory-assignment" key={a.pickupId}>
        <span><b>{a.quantity} {a.item?.toLowerCase()}</b> for {a.request} · {statusNames[a.status]}{a.pickupBy && a.status === 'claimed' ? ` · by ${when(a.pickupBy)}` : ''}</span>
        <Button disabled={busy} onClick={() => open({ kind: 'reassign', assignment: a, from: v })}>Reassign<span className="sr-only"> {a.quantity} {a.item} for {a.request}</span></Button>
      </div>)}
      {!v.active && v.assignments.length > 0 && <p className="error-message" role="status">Deactivated with live work. Reassign it so the shelter is not left waiting.</p>}
      {v.reassignedAway.length > 0 && <details><summary>Earlier assignments ({v.reassignedAway.length})</summary>
        <ul>{v.reassignedAway.map((r, i) => <li key={i}>{r.request} · {when(r.from)} to {when(r.to)}{r.reason ? ` · “${r.reason}”` : ''} · now with {r.now}</li>)}</ul></details>}
      <div className="directory-actions">
        <Button disabled={busy} onClick={() => open({ kind: 'volunteer', entry: v })}>Edit {v.name}</Button>
        <Button disabled={busy} onClick={() => send({ type: 'set-volunteer-active', targetId: v.actor, active: !v.active }, v.active ? 'Volunteer deactivated.' : 'Volunteer reactivated.', false)}>
          {v.active ? 'Deactivate' : 'Reactivate'}<span className="sr-only"> {v.name}</span></Button>
        <Button disabled={busy} onClick={() => open({ kind: 'invite', entry: v })}>New invite link<span className="sr-only"> for {v.name}</span></Button>
      </div>
    </li>)}</ul>
  </>;
}

export function People({ workspace: w, open, busy, send }) {
  const [tab, setTab] = useState('volunteers');
  const d = w.directory;
  if (!d) return <section className="panel"><h1>People</h1><p>The directory is available to coordinators of a private drive.</p></section>;
  return <div className="directory">
    <div className="field-row"><h1>People and shelters</h1>
      <Button variant="primary" onClick={() => open({ kind: tab === 'shelters' ? 'shelter' : 'volunteer' })}>{tab === 'shelters' ? 'Add a shelter' : 'Invite a volunteer'}</Button></div>
    <section className="panel" aria-label="Team workload"><dl className="directory-stats">
      <div><dt>Active volunteers</dt><dd>{d.team.active}</dd></div><div><dt>Free now</dt><dd>{d.team.available}</dd></div>
      <div><dt>On a trip</dt><dd>{d.team.onTrip}</dd></div><div><dt>Items in hand</dt><dd>{d.team.unitsInFlight}</dd></div>
    </dl></section>
    <div className="tabs" role="tablist">{[['volunteers', 'Volunteers', d.volunteers.length], ['shelters', 'Shelters', d.shelters.length]].map(([key, label, count]) =>
      <button key={key} role="tab" type="button" aria-selected={tab === key} className={tab === key ? 'tab tab-active' : 'tab'} onClick={() => setTab(key)}>{label} ({count})</button>)}</div>
    <section className="panel">{tab === 'shelters'
      ? <Shelters list={d.shelters} open={open} busy={busy} send={send} /> : <Volunteers list={d.volunteers} open={open} busy={busy} send={send} />}</section>
  </div>;
}

export function ShelterDialog({ modal, onClose, submit, busy, error }) {
  const s = modal.entry;
  const [problem, setProblem] = useState('');
  return <Dialog title={s ? 'Edit shelter' : 'Add a shelter'} description="Reusable details for a shelter you work with. Use a public area, never a private address." onClose={onClose} busy={busy}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      if (Boolean(f.latitude.value) !== Boolean(f.longitude.value)) { setProblem('Enter both coordinates or clear both.'); return; }
      submit({ type: s ? 'edit-shelter' : 'add-shelter', ...(s && { targetId: s.id }), name: f.name.value, area: f.area.value, capacity: Number(f.capacity.value),
        hours: f.hours.value, verified: f.verified.checked, mapPoint: f.latitude.value ? [f.latitude.valueAsNumber, f.longitude.valueAsNumber] : null }, s ? 'Shelter updated.' : 'Shelter added.');
    }}>
      <label>Shelter name<input name="name" required maxLength={80} defaultValue={s?.name} autoFocus /></label>
      <label>Locality<input name="area" required maxLength={60} defaultValue={s?.area} /></label>
      <div className="form-grid">
        <label>Capacity (people)<input name="capacity" type="number" required min={0} max={999} defaultValue={s?.capacity ?? 0} /></label>
        <label>Opening hours<input name="hours" maxLength={60} defaultValue={s?.hours} placeholder="e.g. Daily 18:00–08:00" /></label>
      </div>
      <div className="form-grid">
        <label>Latitude (optional)<input name="latitude" type="number" step="any" min={-85} max={85} defaultValue={s?.mapPoint?.[0]} /></label>
        <label>Longitude (optional)<input name="longitude" type="number" step="any" min={-180} max={180} defaultValue={s?.mapPoint?.[1]} /></label>
      </div>
      <label className="confirm"><input name="verified" type="checkbox" defaultChecked={s?.verified} /> I have verified this shelter exists and is run by the people named</label>
      <ErrorMessage message={problem || error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>{s ? 'Save shelter' : 'Add shelter'}</Button></div>
    </form>
  </Dialog>;
}

const linkFor = (id, key) => `${location.origin}${location.pathname}#workspace=${id}&key=${key}`;

function LinkBox({ link }) {
  const [copied, setCopied] = useState(false);
  return <div className="share-field"><input aria-label="Volunteer invitation link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
    <Button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy link'}</Button></div>;
}

// The volunteer is created together with their private link, which is shown once.
export function VolunteerDialog({ id, modal, onClose, submit, perform, busy, error }) {
  const v = modal.entry;
  const [link, setLink] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState(false);
  const read = (f) => ({ name: f.name.value, transport: f.transport.value, capacity: Number(f.capacity.value), phone: f.phone.value, availability: f.availability?.value });
  if (link) return <Dialog title="Invitation ready" description="Send this link to the volunteer privately. It is shown only now and anyone who has it can sign in as them." onClose={onClose}>
    <LinkBox link={link} /><div className="dialog-actions"><Button variant="primary" onClick={onClose}>Done</Button></div></Dialog>;
  return <Dialog title={v ? 'Edit volunteer' : 'Invite a volunteer'} description={v ? undefined : 'Creates a profile and a private invitation link.'} onClose={onClose} busy={busy || working}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const f = event.currentTarget.elements, values = read(f);
      if (v) { submit({ type: 'edit-volunteer', targetId: v.actor, ...values }, 'Volunteer updated.'); return; }
      setWorking(true); setProblem('');
      try {
        const key = crypto.randomUUID();
        await perform({ type: 'add-volunteer', key, ...values });
        setLink(linkFor(id, key));
      } catch (e) { setProblem(e.message); } finally { setWorking(false); }
    }}>
      <label>Name<input name="name" required maxLength={48} defaultValue={v?.listed ? v.name : ''} autoFocus /></label>
      <div className="form-grid">
        <label>Transport<Select name="transport" defaultValue={v?.transport ?? 'Car'}>{TRANSPORT.map((t) => <option key={t}>{t}</option>)}</Select></label>
        <label>Carrying capacity (items)<input name="capacity" type="number" required min={1} max={999} defaultValue={v?.capacity ?? 20} /></label>
      </div>
      <label>Phone (optional, visible to coordinators only)<input name="phone" maxLength={20} defaultValue={v?.phone} inputMode="tel" /></label>
      {v && <label>Availability<Select name="availability" defaultValue={v.availability}><option value="available">Available</option><option value="unavailable">Unavailable</option></Select></label>}
      <ErrorMessage message={problem || error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy || working}>Cancel</Button><Button type="submit" variant="primary" disabled={busy || working}>{v ? 'Save volunteer' : 'Create invitation'}</Button></div>
    </form>
  </Dialog>;
}

export function InviteDialog({ id, modal, onClose, perform }) {
  const v = modal.entry;
  const [link, setLink] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState(false);
  return <Dialog title={`New invite link for ${v.name}`} description="The old link and any passkey stop working immediately. Use this when a phone is lost or a link was shared by mistake." onClose={onClose} busy={working}>
    {link ? <><LinkBox link={link} /><div className="dialog-actions"><Button variant="primary" onClick={onClose}>Done</Button></div></> : <>
      <ErrorMessage message={problem} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={working}>Cancel</Button>
        <Button variant="primary" disabled={working} onClick={async () => {
          setWorking(true); setProblem('');
          try { const key = crypto.randomUUID(); await perform({ type: 'reissue-invite', targetId: v.actor, key }); setLink(linkFor(id, key)); }
          catch (e) { setProblem(e.message); } finally { setWorking(false); }
        }}>Replace invitation</Button></div></>}
  </Dialog>;
}

export function ReassignDialog({ workspace, modal, onClose, submit, busy, error }) {
  const { assignment: a, from } = modal;
  const people = workspace.directory.volunteers.filter((v) => v.actor !== from.actor);
  const reason = (v) => !v.active ? 'deactivated' : v.availability === 'unavailable' ? 'unavailable' : v.assignments.length ? 'has a live load' : v.capacity && v.capacity < a.quantity ? `carries ${v.capacity}` : null;
  const ready = people.filter((v) => !reason(v)).sort((x, y) => x.loadUnits - y.loadUnits || y.completedTrips - x.completedTrips);
  return <Dialog title="Reassign this load" description={`${a.quantity} ${a.item?.toLowerCase()} for ${a.request}. The reservation stays the same. Only the volunteer changes, and the history is kept.`} onClose={onClose} busy={busy}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      submit({ type: 'reassign', targetId: a.pickupId, toActor: f.to.value, reason: f.reason.value || undefined }, 'Load reassigned.');
    }}>
      {ready.length === 0 ? <p className="error-message" role="status">No other volunteer is free to take {a.quantity} items. Invite one, or wait for someone to finish.</p> :
        <label>New volunteer<Select name="to" required defaultValue={ready[0].actor}>{ready.map((v) => <option key={v.actor} value={v.actor}>{v.name} · {v.transport ?? 'transport not set'}{v.capacity ? ` · up to ${v.capacity}` : ''} · {v.completedTrips} trips</option>)}</Select></label>}
      {people.some((v) => reason(v)) && <small>Not offered: {people.filter(reason).map((v) => `${v.name} (${reason(v)})`).join(', ')}.</small>}
      <label>Reason (optional)<input name="reason" maxLength={120} placeholder="e.g. Original volunteer fell ill" /></label>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy || !ready.length}>Reassign</Button></div>
    </form>
  </Dialog>;
}

// A volunteer's own availability, transport and capacity. These limit what they can claim.
export function MyProfile({ workspace: w, send, busy }) {
  const p = w.directory?.profile;
  if (w.directory === undefined) return null;
  return <section className="panel"><h2>My volunteer profile</h2>
    <p>{p ? 'Coordinators use this to match and reassign work. Your phone number is visible to coordinators only.' : 'Set up your profile so coordinators can match work to you.'}</p>
    <form className="profile-form" onSubmit={async (event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      await send({ type: 'edit-volunteer', targetId: w.member.actor, name: f.name.value, transport: f.transport.value, capacity: Number(f.capacity.value), availability: f.availability.value, phone: f.phone.value }, 'Profile saved.');
    }}>
      <div className="form-grid">
        <label>Name<input name="name" required maxLength={48} defaultValue={p?.name} /></label>
        <label>Availability<Select name="availability" defaultValue={p?.availability ?? 'available'}><option value="available">Available for pickups</option><option value="unavailable">Unavailable</option></Select></label>
        <label>Transport<Select name="transport" defaultValue={p?.transport ?? 'Car'}>{TRANSPORT.map((t) => <option key={t}>{t}</option>)}</Select></label>
        <label>Carrying capacity (items)<input name="capacity" type="number" required min={1} max={999} defaultValue={p?.capacity ?? 20} /></label>
      </div>
      <label>Phone (optional)<input name="phone" maxLength={20} inputMode="tel" defaultValue={p?.phone} /></label>
      <Button type="submit" variant="primary" disabled={busy}>Save profile</Button>
    </form>
    {p && <small>{p.completedTrips} completed trips · {pct(p.onTimeRate)} on time</small>}
  </section>;
}
