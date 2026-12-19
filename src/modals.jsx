import {ScanCode,Passkey} from './Verify.jsx';
import { SIZES,travelMinutes } from '../server/domain.mjs';
import {nextTask} from './tasks.mjs';
import { driveLabel } from './drives.mjs';
import { useState } from 'react';
import { ArrowRight, CheckCircle2, Clipboard, FlaskConical, PackagePlus, ShieldCheck, XCircle } from 'lucide-react';
import { Button, Dialog, ErrorMessage, ItemIcon, localDateTime, readLocalTime, ScheduleTime, Select } from './ui.jsx';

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
  const name = isStock ? 'Collection point' : 'Shelter';
  const [scheduleChanged,setScheduleChanged]=useState(false);
  const savedDeadline = entry?.neededBy ? localDateTime(entry.neededBy) : '';
  return (
    <Dialog title={`${entry ? 'Edit' : 'Add'} ${subject}`}
      description={entry ? `${entry.name} · ${entry.item}` : isStock ? 'Log a batch of donated winter items.' : 'Record a shelter’s need for one type of winter item.'}
      onClose={onClose} busy={busy}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));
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
          missing.setCustomValidity('Enter both coordinates or clear both.');
          missing.reportValidity();
          return;
        }
        values.mapPoint=lat.value ? [lat.valueAsNumber,lon.valueAsNumber] : null;
        delete values.latitude;
        delete values.longitude;
        submit({ ...values, ...(isStock && {inspected:true}), ...(entry && {planVersion:modal.planVersion}), type: `${action}-${kind}`, quantity: Number(values.quantity), targetId: entry?.id },
          entry ? 'Changes saved.' : isStock ? 'Stock added.' : 'Shelter request added.');
      }}>
        {!entry && !isStock && workspace.directory?.shelters?.some((s) => s.active) && <label>Shelter from your directory (optional)
          <Select name="shelterId" defaultValue="" onChange={(e) => {
            const s = workspace.directory.shelters.find((row) => row.id === e.target.value);
            if (!s) return;
            const f = e.target.form.elements;
            f.name.value = s.name; f.area.value = s.area;
            f.latitude.value = s.mapPoint?.[0] ?? ''; f.longitude.value = s.mapPoint?.[1] ?? '';
          }}>
            <option value="">Not in the directory</option>
            {workspace.directory.shelters.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
          </Select></label>}
        {!entry && <>
          <label>{name}<input name="name" required maxLength={80} autoFocus placeholder={isStock ? 'e.g. Campus winter drive' : 'e.g. Community night shelter'} /></label>
          <label>Locality<input name="area" required maxLength={60} placeholder="e.g. Civil Lines" /></label>
        </>}
        <div className="form-grid">
          {!entry && <label>Item<Select name="item" onChange={e=>setItem(e.target.value)} aria-label="Item">{items.map((item) => <option key={item}>{item}</option>)}</Select></label>}
          <label>{entry ? isStock ? 'Total received' : 'Total requested' : 'Quantity'}
            <input name="quantity" type="number" min={entry ? (isStock ? entry.quantity-entry.available : 0) : 1} max={999}
              required value={total} onChange={e=>setTotal(e.target.value)} placeholder="e.g. 24" autoFocus={Boolean(entry)} />
          </label>
          {!isStock && <label>Priority<Select name="priority" onChange={()=>setScheduleChanged(true)} aria-label="Priority" defaultValue={entry?.priority || 'Normal'}>
            {priorities.map((priority) => <option key={priority}>{priority}</option>)}
          </Select></label>}
        </div>
        {!entry && (workspace.catalog?.sized ?? ['Jackets']).includes(item) && <label>Required size<Select name="size" required defaultValue=""><option value="" disabled>Select size</option>{(workspace.catalog?.sizes ?? SIZES).map(size=><option key={size}>{size}</option>)}</Select></label>}
        {isStock && <label className="confirm"><input type="checkbox" required/>I inspected this lot and counted only clean, usable items.</label>}
        {!isStock && <label>Needed by (optional)
          <input name="neededBy" onChange={()=>setScheduleChanged(true)} type="datetime-local" defaultValue={savedDeadline} aria-describedby="deadline-hint" onInput={(event) => event.currentTarget.setCustomValidity('')} />
          <span className="form-hint" id="deadline-hint">Use the time the shelter needs the items, in your local time.</span>
        </label>}
        {<details className="map-entry">
          <summary>Map location · optional{entry?.mapPoint?' · saved':''}</summary>
          <p className="form-hint">Use a public area center, never a private address{isStock?'. Dispatch uses it as the route start':''}. Coordinates are rounded to two decimals and shared with drive members. Clear both to remove.</p>
          <div className="form-grid">
            {['Latitude','Longitude'].map((label,i)=><label key={label}>{label}
              <input name={label.toLowerCase()} type="number" step="any" min={i?-180:-85} max={i?180:85}
                placeholder={i?'77.22':'28.68'} defaultValue={entry?.mapPoint?.[i]??''}
                onInvalid={e=>{e.target.closest('details').open=true}}
                onInput={e=>{for(const key of ['latitude','longitude']) e.target.form.elements[key].setCustomValidity('')}}/>
            </label>)}
          </div>
        </details>}
        {entry && !isStock && total!=='' && Number(total)<entry.quantity-entry.remaining && <div className="load">
          {entry.delivered} received · {entry.reserved} held. Saving releases unused holds. Items already collected stay with the driver for review in Pickups. Past receipts remain recorded.
        </div>}
        {entry && <p className="form-hint">The total includes items that are already reserved or delivered.</p>}
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : entry ? 'Save changes' : `Add ${subject}`}</Button></div>
      </form>
    </Dialog>
  );
}

export function MatchSummary({ match }) {
  return (
    <div className="match-summary">
      <ItemIcon item={match.request.item} />
      <div><strong>{match.quantity} {match.request.item.toLowerCase()}</strong>
        <span>{match.back?'Return to '+match.source.name:<>{match.source.name} <ArrowRight size={13} /> {match.request.name}</>}</span>
        {!match.back && match.request.neededBy && <span>{match.request.overdue ? 'Delivery was due' : 'Deliver by'} <ScheduleTime at={match.request.neededBy} /></span>}
      </div>
    </div>
  );
}

function PickupTimeField() {
  return <label>Pick up by
    <input name="pickupBy" type="datetime-local" required aria-describedby="pickup-time-hint" onInput={(event) => event.currentTarget.setCustomValidity('')} />
    <span className="form-hint" id="pickup-time-hint">Private drives release uncollected items at this time. Confirm collection online before leaving.</span>
  </label>;
}

export function ClaimDialog({ modal, onClose, submit, busy, error, profile }) {
  const { match, pickup, planVersion } = modal;
  // A volunteer's saved capacity caps what they can reserve. The server enforces the same limit.
  const carry = Math.min(match.quantity, profile?.capacity ?? match.quantity);
  return (
    <Dialog title={pickup ? 'Take over this pickup' : 'Claim this pickup'} onClose={onClose} busy={busy}>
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
        submit(command, pickup ? 'Replacement pickup confirmed.' : 'Pickup claimed.');
      }}>
        <div className={pickup ? undefined : 'form-grid claim-fields'}>
          <label>Volunteer name<input name="volunteer" autoFocus required maxLength={48} placeholder="e.g. Aditi" defaultValue={profile?.name} /></label>
          {!pickup && <label>Items to reserve<input name="quantity" type="number" required min={1} max={carry} defaultValue={carry} /></label>}
        </div>
        <label>Carrying capacity in items<input type="number" min="1" max={profile?.capacity ?? 999} name="capacity" defaultValue={carry} required/></label>
        {profile && <small>Your profile: {profile.transport}, up to {profile.capacity} items{profile.availability === 'unavailable' ? '. You are marked unavailable' : ''}.</small>}
        <small>Allow {travelMinutes(match.source,match.request)} minutes after pickup for this estimated trip.</small>
        <PickupTimeField />
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" icon={CheckCircle2} disabled={busy}>{busy ? 'Claiming…' : 'Confirm claim'}</Button></div>
      </form>
    </Dialog>
  );
}

export function HandoffDialog({ privateDrive,modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const isReturn = modal.kind === 'return';
  const returned = pickup.returned ?? 0;
  const maximum = isReturn ? returned + pickup.unaccounted - (pickup.disputed ?? 0) : pickup.quantity;
  return (
    <Dialog title={isReturn ? 'Record returned items' : 'Record delivery'} onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const amount = event.currentTarget.elements.amount.valueAsNumber;
        const command = isReturn ? { type: 'return-items', totalReturned: amount } : { type: 'deliver', received: amount, handoff:event.currentTarget.elements.handoff?.value, condition:event.currentTarget.elements.condition.value };
        submit({ ...command, targetId: pickup.id },
          isReturn ? 'Returned items are available again.' : 'Delivery recorded. The plan is up to date.');
      }}>
        <label>{isReturn ? 'Total returned to this collection point' : 'How many items did the shelter receive?'}
          <input name="amount" type="number" inputMode="numeric" required autoFocus
            min={isReturn ? returned + 1 : 0} max={maximum} aria-describedby="handoff-hint" />
        </label>
         {privateDrive && !isReturn && <ScanCode/>}
         {!isReturn && <label>Inspection result<Select name="condition">{['Usable','Damaged','Wrong size','Other'].map(c=><option key={c}>{c}</option>)}</Select></label>}
        <label className="confirm"><input type="checkbox" required/>I checked the handoff location and counted the usable items.</label>
        <p className="form-hint" id="handoff-hint">{isReturn
          ? `${returned} already recorded. Include these when entering the total returned so far. Items in an open incident report are resolved from Incidents.`
          : 'If fewer items arrived, the shelter’s remaining need goes back into the plan. Items become available again when their return is recorded.'}</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : isReturn ? 'Save return' : 'Save delivery'}</Button></div>
      </form>
    </Dialog>
  );
}

export function RaceDialog({ workspace,open,modal, onClose, run, busy, results, onPickups, error }) {
  const outcomes = results || [];
  const winnerCount = outcomes.filter((entry) => entry.success).length;
  const blockedCount = outcomes.filter((entry) => entry.status === 409).length;
  return (
    <Dialog title="Try two volunteers" description="Two demo volunteers try to claim the same pickup at once." onClose={onClose} busy={busy}>
      <MatchSummary match={modal.match} />
      <div className="race-list">
        {['Volunteer A', 'Volunteer B'].map((volunteer, index) => {
          const result = outcomes[index];
          return <div className="race-row" key={volunteer}>
            <span>{volunteer}</span>
            {result ? <strong className={result.success ? 'race-success' : 'race-blocked'}>
              {result.success ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              {result.success ? 'Claim accepted' : result.status === 409 ? 'Claim blocked' : 'Request failed'}
            </strong> : <span className="muted">{busy ? 'Claiming…' : 'Ready'}</span>}
          </div>;
        })}
      </div>
      {results && <div className="race-caption" role="status">
        <ShieldCheck size={19} />
        <div><strong>{winnerCount === 1 && blockedCount === 1 ? 'One reservation, zero double bookings.' : 'Both requests finished.'}</strong>
          <p>{winnerCount === 1 && blockedCount === 1 ? 'Only the first volunteer was assigned the pickup.' : 'Check the updated pickup list before trying again.'}</p></div>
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
          <Button onClick={onClose} disabled={busy}>Close</Button>
          {results ? <Button variant="primary" trailing={ArrowRight} onClick={onPickups}>View pickups</Button>
            : <Button type="submit" variant="primary" icon={FlaskConical} disabled={busy}>{busy ? 'Testing…' : 'Send both claims'}</Button>}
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
    <Dialog title="Workspace access" description={demo && workspace.allowBlank===false?'This server creates shared demos only. Use fictional data.':demo?'Demo links allow everyone to edit. Create a blank workspace for private roles.':'Private drive. Keep your own link private. Each invite grants access to this drive.'} onClose={onClose} busy={busy}>
      {workspace.member.role==='coordinator' && rename && <form className="drive-rename" onSubmit={async(event)=>{event.preventDefault();try{await rename(title);setProblem('Drive renamed.')}catch(e){setProblem(e.message)}}}>
        <label>Drive name<input aria-label="Drive name" value={title} maxLength={60} required onChange={e=>setTitle(e.target.value)} placeholder="e.g. North Delhi winter drive"/></label>
        <Button type="submit" disabled={busy||title.trim()===(workspace.title??'')}>Save name</Button>
      </form>}
      {drives.length>1 && <section className="drive-switcher" aria-label="Your drives">
        <h3>Your drives</h3>
        <ul>{drives.map(drive=><li key={drive.id}>
          <span><b>{driveLabel(drive)}</b> <small>{drive.mode==='demo'?'Demo':drive.role}{drive.id===currentId?' · open now':''}</small></span>
          {drive.id!==currentId && <>
            <Button disabled={busy||!canOpen(drive)} aria-label={`Switch to ${driveLabel(drive)}`} onClick={()=>onSwitch(drive.id)}>{canOpen(drive)?'Switch':'Needs its link'}</Button>
            <Button variant="quiet" aria-label={`Forget ${driveLabel(drive)}`} onClick={()=>onForget(drive.id)}>Forget</Button>
          </>}
        </li>)}</ul>
        <small>Switching never skips access checks: the server verifies your key for the drive you open.</small>
      </section>}
      {!demo && !workspace.member.passkey && <Passkey register id={url.split('workspace=')[1]}/>}
      {workspace.member.passkey && <p>Passkey enabled. Use this workspace URL to sign in again.</p>}
      {workspace.member.role==='coordinator' && <>
        <label>Invite a team member<Select value={scope} onChange={e=>{setLink('');setScope(e.target.value)}}>
          <option value="volunteer">Volunteer</option>
          {workspace.requests.filter(r=>!r.archived).map(r=><option key={r.id} value={r.id}>Shelter · {r.name} · {r.item} {r.size}</option>)}
        </Select></label>
        <Button onClick={async()=>{try{setLink(await invite(scope==='volunteer'?'volunteer':'shelter',scope));setProblem('')}catch(e){setProblem(e.message)}}}>Create private invitation</Button>
        <ErrorMessage message={problem}/>
        {!workspace.member.passkey && <><p>Save your coordinator link privately to reopen this drive on another device.</p>
        <Button onClick={()=>navigator.clipboard.writeText(url+'&key='+sessionStorage.getItem('access-'+url.split('workspace=')[1])).then(()=>setProblem('Coordinator link copied.')).catch(()=>setProblem('Clipboard unavailable.'))}>Copy my coordinator link</Button></>}
      </>}
      {(demo || link) && <div className="share-field">
        <input aria-label="Workspace link" readOnly value={link || url} onFocus={(event) => event.currentTarget.select()} />
        <Button icon={Clipboard} onClick={async () => {
          try { await navigator.clipboard.writeText(link || url); setCopied(true); }
          catch { document.querySelector('[aria-label="Workspace link"]')?.focus(); }
        }}>{copied ? 'Copied' : 'Copy link'}</Button>
      </div>}
      <div className="workspace-actions">
        {workspace.allowBlank!==false && <Button icon={PackagePlus} onClick={() => create('empty')} disabled={busy}>New blank workspace</Button>}
        <Button icon={FlaskConical} onClick={() => create('demo')} disabled={busy}>New demo</Button>
        <Button onClick={()=>create('replay')} disabled={busy}>60-blanket demo</Button>
        <Button onClick={()=>create('history')} disabled={busy}>4-week sample history</Button>
      </div>
      <ErrorMessage message={error} />
    </Dialog>
  );
}

export function Offer({workspace,open,modal}){
 const task=nextTask(workspace,modal);
 if(!task)return <p className="delta">No other pickup for this item right now.</p>;
 return <div className="load">
   <strong>Another pickup is available</strong>
   <MatchSummary match={task.match}/>
   <p className="delta">Choose a future pickup before any upcoming deadline.</p>
   <Button onClick={()=>open(task)}>Review next pickup</Button>
 </div>
}
