import { useState } from 'react';
import { draft, previewStock, totals } from './tasks.mjs';
import { ITEMS, alternateFor, applyCommand, workspaceView } from '../server/domain.mjs';
import { Button, Dialog, ErrorMessage, ScheduleTime } from './ui.jsx';

export function CopyText({ text, label }) {
  const [notice, setNotice] = useState('');
  return (
    <div className="copy-note" key={text}>
      <p>{text}</p>
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setNotice('Copied');
          } catch {
            setNotice('Select the message above and copy it manually.');
          }
        }}
      >
        {label}
      </Button>{' '}
      <span role="status">{notice}</span>
    </div>
  );
}

export function Load({ workspace, legs, preview = false, copy = false }) {
  const first = legs[0];
  const source = workspace.stock.find((s) => s.id === first.stockId);
  const destination = (p) =>
    p.revision.leg === 'back' ? source.name : workspace.requests.find((r) => r.id === p.requestId).name;
  const onboard = legs.reduce((sum, p) => sum + (p.status === 'in_transit' ? p.quantity : p.unaccounted), 0);
  const legsLeft = legs.filter((p) => p.status === 'in_transit').length;
  const instructions = legs
    .map((p) => (p.revision.leg === 'back' ? 'Return ' : 'Deliver ') + p.quantity + ' to ' + destination(p))
    .join('. ');
  return (
    <section className="load">
      <strong>
        {first.volunteer} · {first.revision.previousQuantity} {source.item.toLowerCase()} · {onboard}{' '}
        {legs.some((p) => p.status === 'delivered' && p.unaccounted) ? 'still to resolve' : 'on board'}
      </strong>
      {!preview && (
        <div>
          {legsLeft} delivery {legsLeft === 1 ? 'leg' : 'legs'} left
        </div>
      )}
      {legs.map((p) => (
        <div className="leg" key={p.id}>
          <span>
            {{ keep: 'Keep', send: 'Send', back: 'Return' }[p.revision.leg]} · {destination(p)}
          </span>
          <b>{p.quantity}</b>{p.eta && p.status==="in_transit" && <small>Est. <ScheduleTime at={p.eta}/></small>}
          {p.status === 'delivered' && (
            <small>
              {p.received} received · {p.returned ?? 0} returned
            </small>
          )}
          {p.revision.leg === 'back' && (
            <small>
              {p.returned} returned · {p.unaccounted} due
            </small>
          )}
        </div>
      ))}
      {preview && !legs.some((p) => p.revision.leg === 'back') && (
        <div className="leg">
          Return <b>0</b>
        </div>
      )}
      {copy && (
        <p>
          {workspace.requests
            .filter((r) => legs.some((p) => p.requestId === r.id))
            .map((r) => r.name + ' · ' + r.remaining + ' to assign')
            .join(' / ')}
        </p>
      )}
      {copy && legs.every((p) => p.status === 'in_transit' || (p.status === 'return_due' && !p.returned)) && (
        <CopyText
          label="Copy handoff"
          text={
            first.volunteer +
            ', ' +
            instructions +
            '. Record each receipt separately. Report actual counts and keep any balance for return.'
          }
        />
      )}
    </section>
  );
}

export function RevisionDialog({ modal, workspace, onClose, submit, busy, error }) {
  const { pickup, planVersion } = modal;
  const [value, setValue] = useState(modal.total ?? '');
  const [choice, setChoice] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const source = workspace.requests.find((r) => r.id === pickup.requestId);
  const others = source.reserved - pickup.quantity;
  const privateDrive = workspace.member.role !== 'demo';
  const floor = 0;
  const cap = source.delivered + others + pickup.quantity;
  const candidates = workspace.requests.filter((r) => alternateFor(source, r));
  const command = {
    type: 'revise-run',
    targetId: pickup.id,
    sourceTotal: Number(value),
    toRequestId: choice === 'return' ? null : choice,
    confirmed: true,
    planVersion,
  };
  let after, problem;
  if (value !== '' && (Number(value) < floor || Number(value) >= cap))
    problem =
      Number(value) < floor ? 'Other commitments require at least ' + floor + '.' : 'Use Edit for this total.';
  if (!problem && value !== '' && choice) {
    try {
      const next = applyCommand(
        { ...workspace, applied: [] },
        { ...command, id: 'preview' },
        workspace.checkedAt,
        ['preview2', 'preview3'],
      );
      after = workspaceView(next, workspace.storage, workspace.checkedAt);
    } catch (e) {
      problem = e.message;
    }
  }
  const routes = (w, id) =>
    w.matches
      .filter((m) => m.requestId === id)
      .map((m) => m.stockId + ' ' + m.quantity)
      .join(',');
  return (
    <Dialog
      title="Change delivery"
      description={
        source.name +
        ' · ' +
        source.quantity +
        ' requested · ' +
        pickup.volunteer +
        ' carrying ' +
        pickup.quantity +
        ' ' +
        source.item.toLowerCase()
      }
      onClose={onClose}
      busy={busy}
    >
      <form
        onChange={() => setConfirmed(false)}
        onSubmit={(e) => {
          e.preventDefault();
          if (after && confirmed) submit(command, privateDrive ? 'Sent to driver for approval.' : 'Delivery changed.');
        }}
      >
        <p className="form-hint">
          {source.delivered} received · {others} held by others · Minimum {floor}
        </p>
        <label>
          New total requested from this drive, including items already received
          <input
            type="number"
            required
            autoFocus
            readOnly={privateDrive} min={floor}
            max={cap - 1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <fieldset className="choices">
          <legend>Where should extra items go?</legend>
          <small>Priority first, then deadline. Check the site, fit and journey directly.</small>
          {!candidates.length && <p>No other shelter has unassigned need for this item.</p>}
          {candidates.map((r) => (
            <label key={r.id}>
              <input type="radio" name="site" checked={choice === r.id} onChange={() => setChoice(r.id)} />
              <span>
                {r.name} · {r.area} · {r.remaining} {r.item.toLowerCase()} needed · {r.priority}
                {r.neededBy && (
                  <>
                    {' '}
                    · {r.overdue ? 'Was due' : 'Due'} <ScheduleTime at={r.neededBy} />
                  </>
                )}
              </span>
            </label>
          ))}
          <label>
            <input type="radio" name="site" checked={choice === 'return'} onChange={() => setChoice('return')} />
            Return all extra items
          </label>
        </fieldset>
        <ErrorMessage message={problem || error} />
        {after && (
          <div aria-live="polite">
            <Load
              workspace={after}
              legs={after.pickups.filter((p) => p.revision?.changeId === 'preview')}
              preview
            />
            {after.requests.map((r) => {
              const old = workspace.requests.find((x) => x.id === r.id);
              if (r.id !== source.id && r.id !== choice && routes(workspace, r.id) === routes(after, r.id))
                return null;
              return (
                <p className="delta" key={r.id}>
                  {r.name} · Reserved {old.reserved} → {r.reserved} · To assign {old.remaining} → {r.remaining} ·
                  Planned {old.planned} → {r.planned}
                  {routes(workspace, r.id) !== routes(after, r.id) && ' · Suggestions changed'}
                </p>
              );
            })}
          </div>
        )}
        <label className="confirm">
          <input
            type="checkbox"
            disabled={!after}
            checked={confirmed}
            onChange={(e) => {
              e.stopPropagation();
              setConfirmed(e.target.checked);
            }}
          />
          {privateDrive ? 'I checked destinations and estimated travel. Request driver approval.' : 'I confirmed the change with the driver and every affected shelter.'}
        </label>
        <div className="dialog-actions">
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !after || !confirmed}>
            {privateDrive ? 'Request approval' : 'Confirm change'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function Needs({ workspace, open, assign, inspect }) {
  return (
    <section className="panel breakdown">
      <h2>What the drive needs</h2>
      <p>Gaps use today’s available stock. Check pending returns before collecting more.</p>
      {(workspace.catalog?.items ?? ITEMS).map((item) => {
        const { gap, ready, help, pending } = totals(workspace, item);
        const batches = workspace.stock.filter((s) => s.item === item && s.quantity < 999 && !s.archived);
        return (
          <div className="item-line" key={item}>
            <strong>{item}</strong>
            <Button disabled={!gap} onClick={() => open({ kind: 'draft', item })}>
              {gap} more needed
            </Button>
            <Button disabled={!ready} onClick={() => assign(item)}>
              {ready} ready to assign
            </Button>
            <Button disabled={!help} onClick={() => inspect(item, 'help')}>
              {help} {help === 1 ? 'needs' : 'need'} help
            </Button>
            <Button disabled={!pending} onClick={() => inspect(item, 'returns')}>
              {pending} awaiting return
            </Button>
            {gap > 0 && (
              <Button
                variant="quiet"
                disabled={!batches.length}
                title={batches.length ? 'Preview donation' : 'Add an eligible batch first'}
                onClick={() => open({ kind: 'preview', item })}
              >
                What if we collect more?
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function SupplyDialog({ workspace, modal, onClose }) {
  const { item, kind } = modal;
  const [point, setPoint] = useState('');
  const [amount, setAmount] = useState('');
  const batches = workspace.stock.filter((s) => s.item === item && s.quantity < 999 && !s.archived);
  const batch = batches.find((s) => s.id === point) ?? batches[0];
  const after = batch && previewStock(workspace, batch.id, Number(amount));
  const text = draft(workspace, item, point);
  return kind === 'draft' ? (
    <Dialog
      title={'Collect ' + item.toLowerCase()}
      description="Snapshot only. Copying records no donation."
      onClose={onClose}
    >
      <label>
        Collection point (optional)
        <select value={point} onChange={(e) => setPoint(e.target.value)}>
          <option value="">Leave out</option>
          {[...new Set(workspace.stock.filter((s) => !s.archived).map((s) => s.name))]
            .filter((n) => !/(https?:|#workspace=)/i.test(n))
            .map((n) => (
              <option key={n}>{n}</option>
            ))}
        </select>
      </label>
      {text ? (
        <CopyText key={text} label="Copy collection message" text={text} />
      ) : (
        <p>Current stock covers this need.</p>
      )}
    </Dialog>
  ) : (
    <Dialog
      title="What if we collect more?"
      description={'Preview only · ' + item + ' · Version ' + workspace.version}
      onClose={onClose}
    >
      <form onSubmit={(e) => e.preventDefault()}>
        <label>
          Existing batch
          <select
            value={batch?.id}
            onChange={(e) => {
              setPoint(e.target.value);
              setAmount('');
            }}
          >
            {batches.map((s, i) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.area} · {s.quantity} logged · #{i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          Extra {item.toLowerCase()} (1–{999 - batch.quantity})
          <input
            type="number"
            autoFocus
            min="1"
            max={999 - batch.quantity}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        {amount && !after && <ErrorMessage message="Enter a whole quantity within the batch limit." />}
        {after && (
          <div className="load" aria-live="polite">
            <strong>
              Supply gap · {totals(workspace, item).gap} → {totals(after, item).gap}
            </strong>
            {after.requests
              .filter((r) => r.item === item)
              .map((r) => {
                const old = workspace.requests.find((x) => x.id === r.id);
                const delta = r.planned - old.planned;
                const sources = (w) =>
                  w.matches
                    .filter((m) => m.requestId === r.id)
                    .map((m) => w.stock.find((s) => s.id === m.stockId).name + ' × ' + m.quantity)
                    .join(', ') || 'None';
                return (
                  <div className="leg" key={r.id}>
                    {r.name}
                    <b>
                      {old.planned} → {r.planned} ({delta > 0 ? '+' : ''}
                      {delta})
                    </b>
                    <small>
                      {r.delivered} received · {r.reserved} reserved
                    </small>
                    {sources(workspace) !== sources(after) && (
                      <small>
                        {sources(workspace)} → {sources(after)}
                      </small>
                    )}
                  </div>
                );
              })}
            <small>
              Checked <ScheduleTime at={workspace.checkedAt} />. Log actual donations through New entry.
            </small>
          </div>
        )}
        <Button onClick={onClose}>Close preview</Button>
      </form>
    </Dialog>
  );
}
