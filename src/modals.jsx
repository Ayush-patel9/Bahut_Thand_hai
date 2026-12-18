import { useState } from 'react';
import { ArrowRight, CheckCircle2, Clipboard, FlaskConical, PackagePlus, ShieldCheck, XCircle } from 'lucide-react';
import { Button, Dialog, ErrorMessage, ItemIcon, Select } from './ui.jsx';

const items = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
const priorities = ['Normal', 'High', 'Urgent'];

export function EntryDialog({ modal, onClose, submit, busy, error }) {
  const { entry, kind } = modal;
  const isStock = kind === 'stock';
  const action = entry ? 'edit' : 'add';
  const subject = isStock ? 'stock' : 'request';
  const name = isStock ? 'Collection point' : 'Shelter';
  return (
    <Dialog title={`${entry ? 'Edit' : 'Add'} ${subject}`}
      description={entry ? `${entry.name} · ${entry.item}` : isStock ? 'Log a batch of donated winter items.' : 'Record a shelter’s need for one type of winter item.'}
      onClose={onClose} busy={busy}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget));
        submit({ ...values, type: `${action}-${kind}`, quantity: Number(values.quantity), targetId: entry?.id },
          entry ? 'Changes saved.' : isStock ? 'Stock added.' : 'Shelter request added.');
      }}>
        {!entry && <>
          <label>{name}<input name="name" required maxLength={80} autoFocus placeholder={isStock ? 'e.g. Campus winter drive' : 'e.g. Community night shelter'} /></label>
          <label>Locality<input name="area" required maxLength={60} placeholder="e.g. Civil Lines" /></label>
        </>}
        <div className="form-grid">
          {!entry && <label>Item<Select name="item" aria-label="Item">{items.map((item) => <option key={item}>{item}</option>)}</Select></label>}
          <label>{entry ? isStock ? 'Total received' : 'Total requested' : 'Quantity'}
            <input name="quantity" type="number" min={entry ? entry.quantity - (isStock ? entry.available : entry.remaining) : 1} max={999}
              required defaultValue={entry?.quantity} placeholder="e.g. 24" autoFocus={Boolean(entry)} />
          </label>
          {!isStock && <label>Priority<Select name="priority" aria-label="Priority" defaultValue={entry?.priority || 'Normal'}>
            {priorities.map((priority) => <option key={priority}>{priority}</option>)}
          </Select></label>}
        </div>
        {entry && <p className="form-hint">The total includes items that are already reserved or delivered.</p>}
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : entry ? 'Save changes' : `Add ${subject}`}</Button></div>
      </form>
    </Dialog>
  );
}

function MatchSummary({ match }) {
  return (
    <div className="match-summary">
      <ItemIcon item={match.request.item} />
      <div><strong>{match.quantity} {match.request.item.toLowerCase()}</strong>
        <span>{match.source.name} <ArrowRight size={13} /> {match.request.name}</span>
      </div>
    </div>
  );
}

export function ClaimDialog({ modal, onClose, submit, busy, error }) {
  const { match } = modal;
  return (
    <Dialog title="Claim this pickup" description="Reserve items for a volunteer to collect and deliver." onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        submit({
          type: 'claim', stockId: match.stockId, requestId: match.requestId,
          volunteer: values.get('volunteer'), quantity: Number(values.get('quantity')),
        }, 'Pickup claimed.');
      }}>
        <div className="form-grid claim-fields">
          <label>Volunteer name<input name="volunteer" autoFocus required maxLength={48} placeholder="e.g. Aditi" /></label>
          <label>Items to reserve<input name="quantity" type="number" required min={1} max={match.quantity} defaultValue={match.quantity} /></label>
        </div>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" icon={CheckCircle2} disabled={busy}>{busy ? 'Claiming…' : 'Confirm claim'}</Button></div>
      </form>
    </Dialog>
  );
}

export function RaceDialog({ modal, storage, onClose, run, busy, results, onPickups }) {
  const outcomes = results || [];
  const winnerCount = outcomes.filter((entry) => entry.success).length;
  const blockedCount = outcomes.filter((entry) => entry.status === 409).length;
  return (
    <Dialog title="Test a simultaneous claim" description="Two demo volunteers request the last available allocation in parallel." onClose={onClose} busy={busy}>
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
          <p>{winnerCount === 1 && blockedCount === 1 ? `${storage} saved one claim. The other request found the updated allocation and was rejected.` : 'Refresh the matches before running another test.'}</p></div>
      </div>}
      <div className="dialog-actions">
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {results ? <Button variant="primary" trailing={ArrowRight} onClick={onPickups}>View pickups</Button>
          : <Button variant="primary" icon={FlaskConical} onClick={run} disabled={busy}>{busy ? 'Testing…' : 'Run claim race'}</Button>}
      </div>
    </Dialog>
  );
}

export function WorkspaceDialog({ url, onClose, create, busy, error }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title="Share workspace" description="Anyone with this link can open and edit this workspace." onClose={onClose} busy={busy}>
      <div className="share-field">
        <input aria-label="Workspace link" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
        <Button icon={Clipboard} onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(true); }
          catch { document.querySelector('[aria-label="Workspace link"]')?.focus(); }
        }}>{copied ? 'Copied' : 'Copy link'}</Button>
      </div>
      <div className="workspace-actions">
        <Button icon={PackagePlus} onClick={() => create('empty')} disabled={busy}>New blank workspace</Button>
        <Button icon={FlaskConical} onClick={() => create('demo')} disabled={busy}>New demo</Button>
      </div>
      <ErrorMessage message={error} />
    </Dialog>
  );
}
