import {ScanCode,Passkey} from './Verify.jsx';
import { SIZES,travelMinutes } from '../server/domain.mjs';
import {nextTask} from './tasks.mjs';
import { driveLabel } from './drives.mjs';
import { useState } from 'react';
import { ArrowRight, CheckCircle2, Clipboard, FlaskConical, PackagePlus, ShieldCheck, XCircle } from 'lucide-react';
import { Button, Dialog, ErrorMessage, ItemIcon, localDateTime, readLocalTime, ScheduleTime, Select } from './ui.jsx';
import { formatNumber, msg, t, tn } from './i18n.mjs';

const builtInItems = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
const priorities = ['Normal', 'High', 'Urgent'];

export function EntryDialog({ workspace,open,modal, onClose, submit, busy, error }) {
  const { entry, kind } = modal;
  const items = workspace.catalog?.items ?? builtInItems;
  const [total,setTotal]=useState(entry?.quantity??'');
  const isStock = kind === 'stock';
  const [item,setItem]=useState(entry?.item || 'Blankets');
  const action = entry ? 'edit' : 'add';
  const subject = isStock ? 'stock' : 'request';
  const name = isStock ? t('Collection point') : t('Shelter');
  const [scheduleChanged,setScheduleChanged]=useState(false);
  const savedDeadline = entry?.neededBy ? localDateTime(entry.neededBy) : '';
  return (
    <Dialog title={entry ? (isStock ? t('Edit stock') : t('Edit request')) : (isStock ? t('Add stock') : t('Add request'))}
      description={entry ? `${entry.name} · ${t(entry.item)}` : isStock ? t('Log a batch of donated winter items.') : t('Record a shelter’s need for one type of winter item.')}
      onClose={onClose} busy={busy}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));
        if (values.found) values.found = Number(values.found);
        if (!values.shelterId) delete values.shelterId;
        if (!isStock) {
          const input = form.elements.neededBy;
          const neededBy = input.value === savedDeadline ? entry?.neededBy ?? null : readLocalTime(input);
          if (neededBy === undefined) return;
          values.neededBy = neededBy;
        }
        const lat=form.elements.latitude, lon=form.elements.longitude;
        if (Boolean(lat.value)!==Boolean(lon.value)) {
          const missing=lat.value?lon:lat;
          missing.closest('details').open=true;
          missing.setCustomValidity(t('Enter both coordinates or clear both.'));
          missing.reportValidity();
          return;
        }
        values.mapPoint=lat.value ? [lat.valueAsNumber,lon.valueAsNumber] : null;
        delete values.latitude;
        delete values.longitude;
        submit({ ...values, ...(isStock && {inspected:true}), ...(entry && {planVersion:modal.planVersion}), type: `${action}-${kind}`, quantity: Number(values.quantity), targetId: entry?.id },
          entry ? msg('Changes saved.') : isStock ? msg('Stock added.') : msg('Shelter request added.'));
      }}>
        {!entry && !isStock && workspace.directory?.shelters?.some((s) => s.active) && <label>{t("Shelter from your directory (optional)")}
          <Select name="shelterId" defaultValue="" onChange={(e) => {
            const s = workspace.directory.shelters.find((row) => row.id === e.target.value);
            if (!s) return;
            const f = e.target.form.elements;
            f.name.value = s.name; f.area.value = s.area;
            f.latitude.value = s.mapPoint?.[0] ?? ''; f.longitude.value = s.mapPoint?.[1] ?? '';
          }}>
            <option value="">{t("Not in the directory")}</option>
            {workspace.directory.shelters.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
          </Select></label>}
        {!entry && <>
          <label>{name}<input name="name" required maxLength={80} autoFocus placeholder={isStock ? t('e.g. Campus winter drive') : t('e.g. Community night shelter')} /></label>
          <label>{t("Locality")}<input name="area" required maxLength={60} placeholder={t("e.g. Civil Lines")} /></label>
        </>}
        <div className="form-grid">
          {!entry && <label>{t("Item")}<Select name="item" onChange={e=>setItem(e.target.value)} aria-label={t("Item")}>{items.map((item) => <option key={item} value={item}>{t(item)}</option>)}</Select></label>}
          <label>{entry ? isStock ? t('Total received') : t('Total requested') : t('Quantity')}
            <input name="quantity" type="number" min={entry ? (isStock ? entry.quantity-entry.available : 0) : 1} max={999}
              required value={total} onChange={e=>setTotal(e.target.value)} placeholder="e.g. 24" autoFocus={Boolean(entry)} />
          </label>
          {!isStock && <label>{t("Priority")}<Select name="priority" onChange={()=>setScheduleChanged(true)} aria-label={t("Priority")} defaultValue={entry?.priority || 'Normal'}>
            {priorities.map((priority) => <option key={priority} value={priority}>{t(priority)}</option>)}
          </Select></label>}
        </div>
        {!entry && (workspace.catalog?.sized ?? ['Jackets']).includes(item) && <label>{t("Required size")}<Select name="size" required defaultValue=""><option value="" disabled>{t("Select size")}</option>{(workspace.catalog?.sizes ?? SIZES).map(size=><option key={size} value={size}>{t(size)}</option>)}</Select></label>}
        {isStock && entry?.notFound > 0 && <label>{t('Found since pickup (up to {count})', { count: entry.notFound })}
          <input type="number" name="found" min={0} max={entry.notFound} required defaultValue={0} />
        </label>}
        {isStock && <label className="confirm"><input type="checkbox" required/>{t("I inspected this lot and counted only clean, usable items.")}</label>}
        {!isStock && <label>{t("Needed by (optional)")}
          <input name="neededBy" onChange={()=>setScheduleChanged(true)} type="datetime-local" defaultValue={savedDeadline} aria-describedby="deadline-hint" onInput={(event) => event.currentTarget.setCustomValidity('')} />
          <span className="form-hint" id="deadline-hint">{t("Use the time the shelter needs the items, in your local time.")}</span>
        </label>}
        {<details className="map-entry">
          <summary>{entry?.mapPoint ? t('Map location · optional · saved') : t('Map location · optional')}</summary>
          <p className="form-hint">{isStock ? t('Use a public area center, never a private address. Dispatch uses it as the route start. Coordinates are rounded to two decimals and shared with drive members. Clear both to remove.') : t('Use a public area center, never a private address. Coordinates are rounded to two decimals and shared with drive members. Clear both to remove.')}</p>
          <div className="form-grid">
            {['Latitude','Longitude'].map((label,i)=><label key={label}>{t(label)}
              <input name={label.toLowerCase()} type="number" step="any" min={i?-180:-85} max={i?180:85}
                placeholder={i?'77.22':'28.68'} defaultValue={entry?.mapPoint?.[i]??''}
                onInvalid={e=>{e.target.closest('details').open=true}}
                onInput={e=>{for(const key of ['latitude','longitude']) e.target.form.elements[key].setCustomValidity('')}}/>
            </label>)}
          </div>
        </details>}
        {entry && !isStock && total!=='' && Number(total)<entry.quantity-entry.remaining && <div className="load">
          {t("{delivered} received · {reserved} held. Saving releases unused holds. Items already collected stay with the driver for review in Pickups. Past receipts remain recorded.",{delivered:entry.delivered, reserved:entry.reserved})}
        </div>}
        {entry && <p className="form-hint">{t("The total includes items that are already reserved or delivered.")}</p>}
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button><Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : entry ? t('Save changes') : isStock ? t('Add stock') : t('Add request')}</Button></div>
      </form>
    </Dialog>
  );
}

export function MatchSummary({ match }) {
  return (
    <div className="match-summary">
      <ItemIcon item={match.request.item} />
      <div><strong>{formatNumber(match.quantity)} {t(match.request.item).toLowerCase()}</strong>
        <span>{match.back?t('Return to {name}', { name: match.source.name }):<>{match.source.name} <ArrowRight size={13} aria-hidden="true" /> {match.request.name}</>}</span>
        {!match.back && match.request.neededBy && <span>{match.request.overdue ? t('Delivery was due') : t('Deliver by')} <ScheduleTime at={match.request.neededBy} /></span>}
      </div>
    </div>
  );
}

function PickupTimeField() {
  return <label>{t("Pick up by")}
    <input name="pickupBy" type="datetime-local" required aria-describedby="pickup-time-hint" onInput={(event) => event.currentTarget.setCustomValidity('')} />
    <span className="form-hint" id="pickup-time-hint">{t("Private drives release uncollected items at this time. Confirm collection online before leaving.")}</span>
  </label>;
}

export function ClaimDialog({ modal, onClose, submit, busy, error, profile }) {
  const { match, pickup, planVersion } = modal;
  // A volunteer's saved capacity caps what they can reserve. The server enforces the same limit.
  const carry = Math.min(match.quantity, profile?.capacity ?? match.quantity);
  return (
    <Dialog title={pickup ? t('Take over this pickup') : t('Claim this pickup')} onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const pickupBy = readLocalTime(form.elements.pickupBy);
        if (!pickupBy) return;
        const details = { capacity:Number(form.elements.capacity.value), volunteer: form.elements.volunteer.value, pickupBy };
        const command = pickup
          ? { type: 'claim-reopened', targetId: pickup.id, planVersion, ...details }
          : { type: 'claim', stockId: match.stockId, requestId: match.requestId, planVersion, quantity: Number(form.elements.quantity.value), ...details };
        submit(command, pickup ? msg('Replacement pickup confirmed.') : msg('Pickup claimed.'));
      }}>
        <div className={pickup ? undefined : 'form-grid claim-fields'}>
          <label>{t("Volunteer name")}<input name="volunteer" autoFocus required maxLength={48} placeholder={t("e.g. Aditi")} defaultValue={profile?.name} /></label>
          {!pickup && <label>{t("Items to reserve")}<input name="quantity" type="number" required min={1} max={carry} defaultValue={carry} /></label>}
        </div>
        <label>{t("Carrying capacity in items")}<input type="number" min="1" max={profile?.capacity ?? 999} name="capacity" defaultValue={carry} required/></label>
        {profile && <small>{profile.availability === 'unavailable' ? t('Your profile: {transport}, up to {capacity} items. You are marked unavailable.', { transport: t(profile.transport), capacity: profile.capacity }) : t('Your profile: {transport}, up to {capacity} items.', { transport: t(profile.transport), capacity: profile.capacity })}</small>}
        <small>{t("Allow {travelMinutes} minutes after pickup for this estimated trip.",{travelMinutes:travelMinutes(match.source,match.request)})}</small>
        <PickupTimeField />
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button><Button type="submit" variant="primary" icon={CheckCircle2} disabled={busy}>{busy ? t('Claiming…') : t('Confirm claim')}</Button></div>
      </form>
    </Dialog>
  );
}

export function HandoffDialog({ privateDrive,modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const isReturn = modal.kind === 'return';
  const returned = pickup.returned ?? 0;
  const maximum = isReturn ? returned + pickup.unaccounted - (pickup.disputed ?? 0) : pickup.quantity - (pickup.surplus ?? 0);
  return (
    <Dialog title={isReturn ? t('Record returned items') : t('Record delivery')} onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const amount = event.currentTarget.elements.amount.valueAsNumber;
        const command = isReturn ? { type: 'return-items', totalReturned: amount } : { type: 'deliver', received: amount, handoff:event.currentTarget.elements.handoff?.value, condition:event.currentTarget.elements.condition.value };
        submit({ ...command, targetId: pickup.id },
          isReturn ? msg('Returned items are available again.') : msg('Delivery recorded. The plan is up to date.'));
      }}>
        {!isReturn && pickup.surplus > 0 && <p>{t('Confirm up to {count}. The driver takes the rest back.', { count: maximum })}</p>}
        <label>{isReturn ? t('Total returned to this collection point') : t('How many items did the shelter receive?')}
          <input name="amount" type="number" inputMode="numeric" required autoFocus
            min={isReturn ? returned + 1 : 0} max={maximum} defaultValue={!isReturn && pickup.surplus ? maximum : undefined} aria-describedby="handoff-hint" />
        </label>
         {privateDrive && !isReturn && <ScanCode/>}
         {!isReturn && <label>{t("Inspection result")}<Select name="condition">{['Usable','Damaged','Wrong size','Other'].map(c=><option key={c} value={c}>{t(c)}</option>)}</Select></label>}
        <label className="confirm"><input type="checkbox" required/>{t("I checked the handoff location and counted the usable items.")}</label>
        <p className="form-hint" id="handoff-hint">{isReturn
          ? t('{returned} already recorded. Include these when entering the total returned so far. Items in an open incident report are resolved from Incidents.', { returned })
          : t('If fewer items arrived, the shelter’s remaining need goes back into the plan. Items become available again when their return is recorded.')}</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : isReturn ? t('Save return') : t('Save delivery')}</Button></div>
      </form>
    </Dialog>
  );
}

export function RaceDialog({ workspace,open,modal, onClose, run, busy, results, onPickups, error }) {
  const outcomes = results || [];
  const winnerCount = outcomes.filter((entry) => entry.success).length;
  const blockedCount = outcomes.filter((entry) => entry.status === 409).length;
  return (
    <Dialog title={t("Try two volunteers")} description={t("Two demo volunteers try to claim the same pickup at once.")} onClose={onClose} busy={busy}>
      <MatchSummary match={modal.match} />
      <div className="race-list">
        {['Volunteer A', 'Volunteer B'].map((volunteer, index) => {
          const result = outcomes[index];
          return <div className="race-row" key={volunteer}>
            <span>{volunteer}</span>
            {result ? <strong className={result.success ? 'race-success' : 'race-blocked'}>
              {result.success ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              {result.success ? t('Claim accepted') : result.status === 409 ? t('Claim blocked') : t('Request failed')}
            </strong> : <span className="muted">{busy ? t('Claiming…') : t('Ready')}</span>}
          </div>;
        })}
      </div>
      {results && <div className="race-caption" role="status">
        <ShieldCheck size={19} />
        <div><strong>{winnerCount === 1 && blockedCount === 1 ? t('One reservation, zero double bookings.') : t('Both requests finished.')}</strong>
          <p>{winnerCount === 1 && blockedCount === 1 ? t('Only the first volunteer was assigned the pickup.') : t('Check the updated pickup list before trying again.')}</p></div>
      </div>}
      {blockedCount>0 && <Offer workspace={workspace} open={open} modal={modal}/>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (results || busy) return;
        const pickupBy = readLocalTime(event.currentTarget.elements.pickupBy);
        if (pickupBy) run(pickupBy);
      }}>
        {!results && <PickupTimeField />}
        <ErrorMessage message={error} />
        <div className="dialog-actions">
          <Button onClick={onClose} disabled={busy}>{t("Close")}</Button>
          {results ? <Button variant="primary" trailing={ArrowRight} onClick={onPickups}>{t("View pickups")}</Button>
            : <Button type="submit" variant="primary" icon={FlaskConical} disabled={busy}>{busy ? t('Testing…') : t('Send both claims')}</Button>}
        </div>
      </form>
    </Dialog>
  );
}

export function WorkspaceDialog({ workspace,invite,url, onClose, create, busy, error, drives=[], currentId, canOpen=()=>true, onSwitch, onForget, rename }) {
  const [copied, setCopied] = useState(false);
  const [title,setTitle]=useState(workspace.title??'');
  const [link,setLink]=useState('');
  const [scope,setScope]=useState('volunteer');
  const [problem,setProblem]=useState('');
  const demo=workspace.member.role==='demo';
  return (
    <Dialog title={t("Workspace access")} description={demo && workspace.allowBlank===false?t('This server creates shared demos only. Use fictional data.'):demo?t('Demo links allow everyone to edit. Create a blank workspace for private roles.'):t('Private drive. Keep your own link private. Each invite grants access to this drive.')} onClose={onClose} busy={busy}>
      {workspace.member.role==='coordinator' && rename && <form className="drive-rename" onSubmit={async(event)=>{event.preventDefault();try{await rename(title);setProblem(msg('Drive renamed.'))}catch(e){setProblem(e.message)}}}>
        <label>{t("Drive name")}<input aria-label={t("Drive name")} value={title} maxLength={60} required onChange={e=>setTitle(e.target.value)} placeholder={t("e.g. North Delhi winter drive")}/></label>
        <Button type="submit" disabled={busy||title.trim()===(workspace.title??'')}>{t("Save name")}</Button>
      </form>}
      {drives.length>1 && <section className="drive-switcher" aria-label={t("Your drives")}>
        <h3>{t("Your drives")}</h3>
        <ul>{drives.map(drive=><li key={drive.id}>
          <span><b>{driveLabel(drive)}</b> <small>{drive.id===currentId ? t('{kind} · open now', { kind: t(drive.mode==='demo'?'Demo':drive.role) }) : t(drive.mode==='demo'?'Demo':drive.role)}</small></span>
          {drive.id!==currentId && <>
            <Button disabled={busy||!canOpen(drive)} aria-label={t('Switch to {name}', { name: driveLabel(drive) })} onClick={()=>onSwitch(drive.id)}>{canOpen(drive)?t('Switch'):t('Needs its link')}</Button>
            <Button variant="quiet" aria-label={t('Forget {name}', { name: driveLabel(drive) })} onClick={()=>onForget(drive.id)}>{t("Forget")}</Button>
          </>}
        </li>)}</ul>
        <small>{t("Switching never skips access checks: the server verifies your key for the drive you open.")}</small>
      </section>}
      {!demo && !workspace.member.passkey && <Passkey register id={url.split('workspace=')[1]}/>}
      {workspace.member.passkey && <p>{t("Passkey enabled. Use this workspace URL to sign in again.")}</p>}
      {workspace.member.role==='coordinator' && <>
        <label>{t("Invite a team member")}<Select value={scope} onChange={e=>{setLink('');setScope(e.target.value)}}>
          <option value="volunteer">{t("Volunteer")}</option>
          {workspace.requests.filter(r=>!r.archived).map(r=><option key={r.id} value={r.id}>{t('Shelter · {name} · {item} {size}', { name: r.name, item: t(r.item), size: r.size ? t(r.size) : '' })}</option>)}
        </Select></label>
        <Button onClick={async()=>{try{setLink(await invite(scope==='volunteer'?'volunteer':'shelter',scope));setProblem('')}catch(e){setProblem(e.message)}}}>{t("Create private invitation")}</Button>
        <ErrorMessage message={problem}/>
        {!workspace.member.passkey && <><p>{t("Save your coordinator link privately to reopen this drive on another device.")}</p>
        <Button onClick={()=>navigator.clipboard.writeText(url+'&key='+sessionStorage.getItem('access-'+url.split('workspace=')[1])).then(()=>setProblem(msg('Coordinator link copied.'))).catch(()=>setProblem(msg('Clipboard unavailable.')))}>{t("Copy my coordinator link")}</Button></>}
      </>}
      {(demo || link) && <div className="share-field">
        <input aria-label={t("Workspace link")} readOnly value={link || url} onFocus={(event) => event.currentTarget.select()} />
        <Button icon={Clipboard} onClick={async () => {
          try { await navigator.clipboard.writeText(link || url); setCopied(true); }
          catch { document.querySelector('[aria-label="Workspace link"]')?.focus(); }
        }}>{copied ? t('Copied') : t('Copy link')}</Button>
      </div>}
      <div className="workspace-actions">
        {workspace.allowBlank!==false && <Button icon={PackagePlus} onClick={() => create('empty')} disabled={busy}>{t("New blank workspace")}</Button>}
        <Button onClick={() => create('story')} disabled={busy}>{t("The 20-blanket story")}</Button>
        <Button onClick={() => create('own')} disabled={busy}>{t("Start my own drive")}</Button>
        <Button icon={FlaskConical} onClick={() => create('demo')} disabled={busy}>{t("Bigger sample drive")}</Button>
        <Button onClick={()=>create('replay')} disabled={busy}>{t("60-blanket demo")}</Button>
        <Button onClick={()=>create('history')} disabled={busy}>{t("4-week sample history")}</Button>
      </div>
      <ErrorMessage message={error} />
    </Dialog>
  );
}

export function Offer({workspace,open,modal}){
 const task=nextTask(workspace,modal);
 if(!task)return <p className="delta">{t("No other pickup for this item right now.")}</p>;
 return <div className="load">
   <strong>{t("Another pickup is available")}</strong>
   <MatchSummary match={task.match}/>
   <p className="delta">{t("Choose a future pickup before any upcoming deadline.")}</p>
   <Button onClick={()=>open(task)}>{t("Review next pickup")}</Button>
 </div>
}
