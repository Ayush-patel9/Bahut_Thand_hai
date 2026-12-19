import { useMemo, useState } from 'react';
import { Button, Dialog, Empty, ErrorMessage, Pill, Select } from './ui.jsx';
import { dateTime, formatNumber, msg, t, tn } from './i18n.mjs';

export const TRANSPORT = [msg('On foot'), msg('Bicycle'), msg('Motorcycle'), msg('Car'), msg('Van'), msg('Truck')];
const pct = (value) => value === null || value === undefined ? '—' : formatNumber(value) + '%';
const when = (at) => at ? dateTime(at, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const statusNames = { claimed: msg('Waiting for pickup'), in_transit: msg('On the way'), return_due: msg('Return due') };
const match = (text, query) => !query || text.toLowerCase().includes(query.trim().toLowerCase());

function Controls({ search, setSearch, label, children }) {
  return <div className="directory-controls" role="search">
    <label>{t("Search")}<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={label} /></label>
    {children}
  </div>;
}
const Filter = ({ label, value, set, options }) => <label>{label}<Select value={value} onChange={(e) => set(e.target.value)}>
  {options.map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}</Select></label>;

function Shelters({ list, open, busy, send }) {
  const [search, setSearch] = useState(''), [status, setStatus] = useState('active'), [verified, setVerified] = useState('all'), [sort, setSort] = useState('name');
  const rows = useMemo(() => list.filter((s) => match(`${s.name} ${s.area}`, search) &&
      (status === 'all' || (status === 'active') === s.active) && (verified === 'all' || (verified === 'yes') === s.verified))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'fulfilment' ? (a.fulfilmentRate ?? 101) - (b.fulfilmentRate ?? 101)
      : sort === 'open' ? b.current - a.current : b.capacity - a.capacity), [list, search, status, verified, sort]);
  return <>
    <Controls search={search} setSearch={setSearch} label={t("Name or locality")}>
      <Filter label={t("Status")} value={status} set={setStatus} options={[['active', msg('Active')], ['inactive', msg('Deactivated')], ['all', msg('All')]]} />
      <Filter label={t("Verification")} value={verified} set={setVerified} options={[['all', msg('Any')], ['yes', msg('Verified')], ['no', msg('Not verified')]]} />
      <Filter label={t("Sort by")} value={sort} set={setSort} options={[['name', msg('Name')], ['fulfilment', msg('Lowest fulfilment first')], ['open', msg('Most open requests')], ['capacity', msg('Largest capacity')]]} />
    </Controls>
    <p aria-live="polite" className="directory-count">{t("{length} of {length2} shelters",{length:rows.length, length2:list.length})}</p>
    {!list.length && <Empty title={t("No shelters yet")} description={t("Add the shelters you work with once, then pick them when you log a request.")} action={<Button variant="primary" onClick={() => open({ kind: 'shelter' })}>{t("Add a shelter")}</Button>} />}
    <ul className="directory-list">{rows.map((s) => <li key={s.id} className={'directory-card' + (s.active ? '' : ' inactive')}>
      <div className="directory-head"><h3>{s.name}</h3>
        <Pill tone={s.verified ? 'mint' : 'peach'}>{s.verified ? t('Verified') : t('Not verified')}</Pill>
        {!s.active && <Pill tone="neutral">{t("Deactivated")}</Pill>}</div>
      <p>{t('{area} · capacity {capacity}', { area: s.area, capacity: s.capacity })}{s.hours ? ' · ' + t('open {hours}', { hours: s.hours }) : ''}{s.mapPoint ? ' · ' + t('location set') : ''}</p>
      <dl className="directory-stats">
        <div><dt>{t("Open requests")}</dt><dd>{formatNumber(s.current)}</dd></div><div><dt>{t("Past requests")}</dt><dd>{formatNumber(s.past)}</dd></div>
        <div><dt>{t("Deliveries")}</dt><dd>{formatNumber(s.deliveries)}</dd></div><div><dt>{t("Fulfilment")}</dt><dd>{pct(s.fulfilmentRate)}</dd></div>
      </dl>
      {s.requests.length > 0 && <details><summary>{t("Requests and delivery history ({length})",{length:s.requests.length})}</summary>
        <ul>{s.requests.map((r) => <li key={r.id}>{t(r.item)}{r.size ? ' ' + t(r.size) : ''} {t('· {delivered} of {quantity} delivered · {priority}', { delivered: r.delivered, quantity: r.quantity, priority: t(r.priority) })}{r.past ? ' · ' + t('past') : ' · ' + t('open')}</li>)}</ul></details>}
      <div className="directory-actions">
        <Button disabled={busy} onClick={() => open({ kind: 'shelter', entry: s })}>{t("Edit {name}",{name:s.name})}</Button>
        <Button disabled={busy} onClick={() => send({ type: 'set-shelter-active', targetId: s.id, active: !s.active }, s.active ? msg('Shelter deactivated.') : msg('Shelter reactivated.'), false)}>
          {s.active ? t('Deactivate') : t('Reactivate')}<span className="sr-only"> {s.name}</span></Button>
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
    <Controls search={search} setSearch={setSearch} label={t("Name or transport")}>
      <Filter label={t("Status")} value={status} set={setStatus} options={[['active', msg('Active (and deactivated with live work)')], ['inactive', msg('Deactivated')], ['all', msg('All')]]} />
      <Filter label={t("Availability")} value={availability} set={setAvailability} options={[['all', msg('Any')], ['free', msg('Free now')], ['trip', msg('On a trip')], ['off', msg('Unavailable')]]} />
      <Filter label={t("Transport")} value={transport} set={setTransport} options={[['all', msg('Any')], ...TRANSPORT.map((mode) => [mode, mode])]} />
      <Filter label={t("Sort by")} value={sort} set={setSort} options={[['name', msg('Name')], ['load', msg('Heaviest workload')], ['trips', msg('Most completed trips')], ['ontime', msg('Best on-time rate')]]} />
    </Controls>
    <p aria-live="polite" className="directory-count">{t("{length} of {length2} volunteers",{length:rows.length, length2:list.length})}</p>
    {!list.length && <Empty title={t("No volunteers yet")} description={t("Invite a volunteer with their vehicle and carrying capacity. They get a private link.")} action={<Button variant="primary" onClick={() => open({ kind: 'volunteer' })}>{t("Invite a volunteer")}</Button>} />}
    <ul className="directory-list">{rows.map((v) => <li key={v.actor} className={'directory-card' + (v.active ? '' : ' inactive')}>
      <div className="directory-head"><h3>{v.name}</h3>
        {!v.active ? <Pill tone="neutral">{t("Deactivated")}</Pill> : <Pill tone={v.availability === 'available' ? 'mint' : 'peach'}>{v.availability === 'available' ? (v.assignments.length ? t('On a trip') : t('Available')) : t('Unavailable')}</Pill>}
        {!v.listed && <Pill tone="peach">{t("No profile yet")}</Pill>}</div>
      <p>{v.transport ? t(v.transport) : t('Transport not set')}{v.capacity ? ' · ' + t('carries up to {capacity}', { capacity: v.capacity }) : ''}{v.phone ? ` · ${v.phone}` : ''}</p>
      <dl className="directory-stats">
        <div><dt>{t("Active assignments")}</dt><dd>{formatNumber(v.assignments.length)}</dd></div><div><dt>{t("Items in hand")}</dt><dd>{formatNumber(v.loadUnits)}{v.capacity ? ` / ${formatNumber(v.capacity)}` : ''}</dd></div>
        <div><dt>{t("Completed trips")}</dt><dd>{formatNumber(v.completedTrips)}</dd></div><div><dt>{t("On time")}</dt><dd>{pct(v.onTimeRate)}</dd></div>
      </dl>
      {v.capacity > 0 && <div className="load-bar" role="img" aria-label={t('{used} of {capacity} items', { used: v.loadUnits, capacity: v.capacity })}><span style={{ width: Math.min(100, 100 * v.loadUnits / v.capacity) + '%' }} /></div>}
      {v.assignments.map((a) => <div className="directory-assignment" key={a.pickupId}>
        <span><b>{formatNumber(a.quantity)} {t(a.item ?? '').toLowerCase()}</b> {t('for {request} ·', { request: a.request })} {t(statusNames[a.status])}{a.pickupBy && a.status === 'claimed' ? ' · ' + t('by {time}', { time: when(a.pickupBy) }) : ''}</span>
        <Button disabled={busy} onClick={() => open({ kind: 'reassign', assignment: a, from: v })}>{t("Reassign")}<span className="sr-only"> {t("{quantity} {item} for {request}",{quantity:a.quantity, item:t(a.item ?? ''), request:a.request})}</span></Button>
      </div>)}
      {!v.active && v.assignments.length > 0 && <p className="error-message" role="status">{t("Deactivated with live work. Reassign it so the shelter is not left waiting.")}</p>}
      {v.reassignedAway.length > 0 && <details><summary>{t("Earlier assignments ({length})",{length:v.reassignedAway.length})}</summary>
        <ul>{v.reassignedAway.map((r, i) => <li key={i}>{t("{request} · {when} to {when2}",{request:r.request, when:when(r.from), when2:when(r.to)})}{r.reason ? ` · “${r.reason}”` : ''} {t("· now with {now}",{now:r.now})}</li>)}</ul></details>}
      <div className="directory-actions">
        <Button disabled={busy} onClick={() => open({ kind: 'volunteer', entry: v })}>{t("Edit {name}",{name:v.name})}</Button>
        <Button disabled={busy} onClick={() => send({ type: 'set-volunteer-active', targetId: v.actor, active: !v.active }, v.active ? msg('Volunteer deactivated.') : msg('Volunteer reactivated.'), false)}>
          {v.active ? t('Deactivate') : t('Reactivate')}<span className="sr-only"> {v.name}</span></Button>
        <Button disabled={busy} onClick={() => open({ kind: 'invite', entry: v })}>{t("New invite link")}<span className="sr-only"> {t("for {name}",{name:v.name})}</span></Button>
      </div>
    </li>)}</ul>
  </>;
}

export function People({ workspace: w, open, busy, send }) {
  const [tab, setTab] = useState('volunteers');
  const d = w.directory;
  if (!d) return <section className="panel"><h1>{t("People")}</h1><p>{t("The directory is available to coordinators of a private drive.")}</p></section>;
  return <div className="directory">
    <div className="field-row"><h1>{t("People and shelters")}</h1>
      <Button variant="primary" onClick={() => open({ kind: tab === 'shelters' ? 'shelter' : 'volunteer' })}>{tab === 'shelters' ? t('Add a shelter') : t('Invite a volunteer')}</Button></div>
    <section className="panel" aria-label={t("Team workload")}><dl className="directory-stats">
      <div><dt>{t("Active volunteers")}</dt><dd>{formatNumber(d.team.active)}</dd></div><div><dt>{t("Free now")}</dt><dd>{formatNumber(d.team.available)}</dd></div>
      <div><dt>{t("On a trip")}</dt><dd>{formatNumber(d.team.onTrip)}</dd></div><div><dt>{t("Items in hand")}</dt><dd>{formatNumber(d.team.unitsInFlight)}</dd></div>
    </dl></section>
    <div className="tabs" role="tablist">{[['volunteers', t('Volunteers'), d.volunteers.length], ['shelters', t('Shelters'), d.shelters.length]].map(([key, label, count]) =>
      <button key={key} role="tab" type="button" aria-selected={tab === key} className={tab === key ? 'tab tab-active' : 'tab'} onClick={() => setTab(key)}>{label} ({formatNumber(count)})</button>)}</div>
    <section className="panel">{tab === 'shelters'
      ? <Shelters list={d.shelters} open={open} busy={busy} send={send} /> : <Volunteers list={d.volunteers} open={open} busy={busy} send={send} />}</section>
  </div>;
}

export function ShelterDialog({ modal, onClose, submit, busy, error }) {
  const s = modal.entry;
  const [problem, setProblem] = useState('');
  return <Dialog title={s ? t('Edit shelter') : t('Add a shelter')} description={t("Reusable details for a shelter you work with. Use a public area, never a private address.")} onClose={onClose} busy={busy}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      if (Boolean(f.latitude.value) !== Boolean(f.longitude.value)) { setProblem(t('Enter both coordinates or clear both.')); return; }
      submit({ type: s ? 'edit-shelter' : 'add-shelter', ...(s && { targetId: s.id }), name: f.name.value, area: f.area.value, capacity: Number(f.capacity.value),
        hours: f.hours.value, verified: f.verified.checked, mapPoint: f.latitude.value ? [f.latitude.valueAsNumber, f.longitude.valueAsNumber] : null }, s ? msg('Shelter updated.') : msg('Shelter added.'));
    }}>
      <label>{t("Shelter name")}<input name="name" required maxLength={80} defaultValue={s?.name} autoFocus /></label>
      <label>{t("Locality")}<input name="area" required maxLength={60} defaultValue={s?.area} /></label>
      <div className="form-grid">
        <label>{t("Capacity (people)")}<input name="capacity" type="number" required min={0} max={999} defaultValue={s?.capacity ?? 0} /></label>
        <label>{t("Opening hours")}<input name="hours" maxLength={60} defaultValue={s?.hours} placeholder={t("e.g. Daily 18:00–08:00")} /></label>
      </div>
      <div className="form-grid">
        <label>{t("Latitude (optional)")}<input name="latitude" type="number" step="any" min={-85} max={85} defaultValue={s?.mapPoint?.[0]} /></label>
        <label>{t("Longitude (optional)")}<input name="longitude" type="number" step="any" min={-180} max={180} defaultValue={s?.mapPoint?.[1]} /></label>
      </div>
      <label className="confirm"><input name="verified" type="checkbox" defaultChecked={s?.verified} /> {t("I have verified this shelter exists and is run by the people named")}</label>
      <ErrorMessage message={problem || error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button><Button type="submit" variant="primary" disabled={busy}>{s ? t('Save shelter') : t('Add shelter')}</Button></div>
    </form>
  </Dialog>;
}

const linkFor = (id, key) => `${location.origin}${location.pathname}#workspace=${id}&key=${key}`;

function LinkBox({ link }) {
  const [copied, setCopied] = useState(false);
  return <div className="share-field"><input aria-label={t("Volunteer invitation link")} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
    <Button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? t('Copied') : t('Copy link')}</Button></div>;
}

// The volunteer is created together with their private link, which is shown once.
export function VolunteerDialog({ id, modal, onClose, submit, perform, busy, error }) {
  const v = modal.entry;
  const [link, setLink] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState(false);
  const read = (f) => ({ name: f.name.value, transport: f.transport.value, capacity: Number(f.capacity.value), phone: f.phone.value, availability: f.availability?.value });
  if (link) return <Dialog title={t("Invitation ready")} description={t("Send this link to the volunteer privately. It is shown only now and anyone who has it can sign in as them.")} onClose={onClose}>
    <LinkBox link={link} /><div className="dialog-actions"><Button variant="primary" onClick={onClose}>{t("Done")}</Button></div></Dialog>;
  return <Dialog title={v ? t('Edit volunteer') : t('Invite a volunteer')} description={v ? undefined : t('Creates a profile and a private invitation link.')} onClose={onClose} busy={busy || working}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const f = event.currentTarget.elements, values = read(f);
      if (v) { submit({ type: 'edit-volunteer', targetId: v.actor, ...values }, msg('Volunteer updated.')); return; }
      setWorking(true); setProblem('');
      try {
        const key = crypto.randomUUID();
        await perform({ type: 'add-volunteer', key, ...values });
        setLink(linkFor(id, key));
      } catch (e) { setProblem(e.message); } finally { setWorking(false); }
    }}>
      <label>{t("Name")}<input name="name" required maxLength={48} defaultValue={v?.listed ? v.name : ''} autoFocus /></label>
      <div className="form-grid">
        <label>{t("Transport")}<Select name="transport" defaultValue={v?.transport ?? 'Car'}>{TRANSPORT.map((mode) => <option key={mode} value={mode}>{t(mode)}</option>)}</Select></label>
        <label>{t("Carrying capacity (items)")}<input name="capacity" type="number" required min={1} max={999} defaultValue={v?.capacity ?? 20} /></label>
      </div>
      <label>{t("Phone (optional, visible to coordinators only)")}<input name="phone" maxLength={20} defaultValue={v?.phone} inputMode="tel" /></label>
      {v && <label>{t("Availability")}<Select name="availability" defaultValue={v.availability}><option value="available">{t("Available")}</option><option value="unavailable">{t("Unavailable")}</option></Select></label>}
      <ErrorMessage message={problem || error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy || working}>{t("Cancel")}</Button><Button type="submit" variant="primary" disabled={busy || working}>{v ? t('Save volunteer') : t('Create invitation')}</Button></div>
    </form>
  </Dialog>;
}

export function InviteDialog({ id, modal, onClose, perform }) {
  const v = modal.entry;
  const [link, setLink] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState(false);
  return <Dialog title={t('New invite link for {name}', { name: v.name })} description={t("The old link and any passkey stop working immediately. Use this when a phone is lost or a link was shared by mistake.")} onClose={onClose} busy={working}>
    {link ? <><LinkBox link={link} /><div className="dialog-actions"><Button variant="primary" onClick={onClose}>{t("Done")}</Button></div></> : <>
      <ErrorMessage message={problem} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={working}>{t("Cancel")}</Button>
        <Button variant="primary" disabled={working} onClick={async () => {
          setWorking(true); setProblem('');
          try { const key = crypto.randomUUID(); await perform({ type: 'reissue-invite', targetId: v.actor, key }); setLink(linkFor(id, key)); }
          catch (e) { setProblem(e.message); } finally { setWorking(false); }
        }}>{t("Replace invitation")}</Button></div></>}
  </Dialog>;
}

export function ReassignDialog({ workspace, modal, onClose, submit, busy, error }) {
  const { assignment: a, from } = modal;
  const people = workspace.directory.volunteers.filter((v) => v.actor !== from.actor);
  const reason = (v) => !v.active ? t('deactivated') : v.availability === 'unavailable' ? t('unavailable') : v.assignments.length ? t('has a live load') : v.capacity && v.capacity < a.quantity ? t('carries {capacity}', { capacity: v.capacity }) : null;
  const ready = people.filter((v) => !reason(v)).sort((x, y) => x.loadUnits - y.loadUnits || y.completedTrips - x.completedTrips);
  return <Dialog title={t("Reassign this load")} description={t('{quantity} {item} for {request}. The reservation stays the same. Only the volunteer changes, and the history is kept.', { quantity: a.quantity, item: t(a.item ?? '').toLowerCase(), request: a.request })} onClose={onClose} busy={busy}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      submit({ type: 'reassign', targetId: a.pickupId, toActor: f.to.value, reason: f.reason.value || undefined }, msg('Load reassigned.'));
    }}>
      {ready.length === 0 ? <p className="error-message" role="status">{t("No other volunteer is free to take {quantity} items. Invite one, or wait for someone to finish.",{quantity:a.quantity})}</p> :
        <label>{t("New volunteer")}<Select name="to" required defaultValue={ready[0].actor}>{ready.map((v) => <option key={v.actor} value={v.actor}>{v.name} · {v.transport ? t(v.transport) : t('transport not set')}{v.capacity ? ' · ' + t('up to {capacity}', { capacity: v.capacity }) : ''} {t('· {completedTrips} trips', { completedTrips: v.completedTrips })}</option>)}</Select></label>}
      {people.some((v) => reason(v)) && <small>{t("Not offered:")} {people.filter(reason).map((v) => `${v.name} (${reason(v)})`).join(', ')}.</small>}
      <label>{t("Reason (optional)")}<input name="reason" maxLength={120} placeholder={t("e.g. Original volunteer fell ill")} /></label>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button><Button type="submit" variant="primary" disabled={busy || !ready.length}>{t("Reassign")}</Button></div>
    </form>
  </Dialog>;
}

// A volunteer's own availability, transport and capacity. These limit what they can claim.
export function MyProfile({ workspace: w, send, busy }) {
  const p = w.directory?.profile;
  if (w.directory === undefined) return null;
  return <section className="panel"><h2>{t("My volunteer profile")}</h2>
    <p>{p ? t('Coordinators use this to match and reassign work. Your phone number is visible to coordinators only.') : t('Set up your profile so coordinators can match work to you.')}</p>
    <form className="profile-form" onSubmit={async (event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      await send({ type: 'edit-volunteer', targetId: w.member.actor, name: f.name.value, transport: f.transport.value, capacity: Number(f.capacity.value), availability: f.availability.value, phone: f.phone.value }, msg('Profile saved.'));
    }}>
      <div className="form-grid">
        <label>{t("Name")}<input name="name" required maxLength={48} defaultValue={p?.name} /></label>
        <label>{t("Availability")}<Select name="availability" defaultValue={p?.availability ?? 'available'}><option value="available">{t("Available for pickups")}</option><option value="unavailable">{t("Unavailable")}</option></Select></label>
        <label>{t("Transport")}<Select name="transport" defaultValue={p?.transport ?? 'Car'}>{TRANSPORT.map((mode) => <option key={mode} value={mode}>{t(mode)}</option>)}</Select></label>
        <label>{t("Carrying capacity (items)")}<input name="capacity" type="number" required min={1} max={999} defaultValue={p?.capacity ?? 20} /></label>
      </div>
      <label>{t("Phone (optional)")}<input name="phone" maxLength={20} inputMode="tel" defaultValue={p?.phone} /></label>
      <Button type="submit" variant="primary" disabled={busy}>{t("Save profile")}</Button>
    </form>
    {p && <small>{t("{completedTrips} completed trips · {pct} on time",{completedTrips:p.completedTrips, pct:pct(p.onTimeRate)})}</small>}
  </section>;
}
