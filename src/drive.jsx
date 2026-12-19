import { useState } from 'react';
import { draft, previewStock, totals } from './tasks.mjs';
import { ITEMS, alternateFor, applyCommand, workspaceView } from '../server/domain.mjs';
import { Button, Dialog, ErrorMessage, ScheduleTime } from './ui.jsx';
import { formatNumber, msg, t, tn } from './i18n.mjs';

export function CopyText({ text, label }) {
  const [notice, setNotice] = useState('');
  return (
    <div className="copy-note" key={text}>
      <p>{text}</p>
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setNotice(t('Copied'));
          } catch {
            setNotice(t('Select the message above and copy it manually.'));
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
    .map((p) => t(p.revision.leg === 'back' ? 'Return {quantity} to {name}' : 'Deliver {quantity} to {name}', { quantity: p.quantity, name: destination(p) }))
    .join('. ');
  return (
    <section className="load">
      <strong>
        {first.volunteer} · {formatNumber(first.revision.previousQuantity)} {t(source.item).toLowerCase()} · {legs.some((p) => p.status === 'delivered' && p.unaccounted) ? t('{count} still to resolve', { count: onboard }) : t('{count} on board', { count: onboard })}
      </strong>
      {!preview && (
        <div>
          {tn(legsLeft, '{count} delivery leg left', '{count} delivery legs left')}
        </div>
      )}
      {legs.map((p) => (
        <div className="leg" key={p.id}>
          <span>
            {{ keep: t('Keep'), send: t('Send'), back: t('Return') }[p.revision.leg]} · {destination(p)}
          </span>
          <b>{formatNumber(p.quantity)}</b>{p.eta && p.status==="in_transit" && <small>{t("Est.")} <ScheduleTime at={p.eta}/></small>}
          {p.status === 'delivered' && (
            <small>
              {t('{received} received · {returned} returned', { received: p.received, returned: p.returned ?? 0 })}
            </small>
          )}
          {p.revision.leg === 'back' && (
            <small>
              {t("{returned} returned · {unaccounted} due",{returned:p.returned, unaccounted:p.unaccounted})}
            </small>
          )}
        </div>
      ))}
      {preview && !legs.some((p) => p.revision.leg === 'back') && (
        <div className="leg">
          {t("Return")} <b>0</b>
        </div>
      )}
      {copy && (
        <p>
          {workspace.requests
            .filter((r) => legs.some((p) => p.requestId === r.id))
            .map((r) => r.name + ' · ' + t('{count} to assign', { count: r.remaining }))
            .join(' / ')}
        </p>
      )}
      {copy && legs.every((p) => p.status === 'in_transit' || (p.status === 'return_due' && !p.returned)) && (
        <CopyText
          label={t("Copy handoff")}
          text={first.volunteer + ', ' + instructions + t('. Record each receipt separately. Report actual counts and keep any balance for return.')}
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
  // In private drives and the story, a change waits for the driver's yes.
  const privateDrive = workspace.member.role !== 'demo' || workspace.variant === 'story';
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
      Number(value) < floor ? t('Other commitments require at least {floor}.', { floor }) : t('Use Edit for this total.');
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
      title={t("Change delivery")}
      description={
        source.name +
        ' · ' +
        t('{quantity} requested · {volunteer} carrying {carrying}', { quantity: source.quantity, volunteer: pickup.volunteer, carrying: pickup.quantity }) +
        ' ' +
        t(source.item).toLowerCase()
      }
      onClose={onClose}
      busy={busy}
    >
      <form
        onChange={() => setConfirmed(false)}
        onSubmit={(e) => {
          e.preventDefault();
          if (after && confirmed) submit(command, privateDrive ? msg('Sent to driver for approval.') : msg('Delivery changed.'));
        }}
      >
        <p className="form-hint">
          {t("{delivered} received · {others} held by others · Minimum {floor}",{delivered:source.delivered, others, floor})}
        </p>
        <label>
          {t("New total requested from this drive, including items already received")}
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
          <legend>{t("Where should extra items go?")}</legend>
          <small>{t("Priority first, then deadline. Check the site, fit and journey directly.")}</small>
          {!candidates.length && <p>{t("No other shelter has unassigned need for this item.")}</p>}
          {candidates.map((r) => (
            <label key={r.id}>
              <input type="radio" name="site" checked={choice === r.id} onChange={() => setChoice(r.id)} />
              <span>
                {t('{name} · {area} · {remaining} {item} needed · {priority}', { name: r.name, area: r.area, remaining: r.remaining, item: t(r.item).toLowerCase(), priority: t(r.priority) })}
                {r.neededBy && (
                  <>
                    {' '}
                    · {r.overdue ? t('Was due') : t('Due')} <ScheduleTime at={r.neededBy} />
                  </>
                )}
              </span>
            </label>
          ))}
          <label>
            <input type="radio" name="site" checked={choice === 'return'} onChange={() => setChoice('return')} />
            {t("Return all extra items")}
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
                  {t("{name} · Reserved {reserved} → {reserved2} · To assign {remaining} → {remaining2} · Planned {planned} → {planned2}",{name:r.name, reserved:old.reserved, reserved2:r.reserved, remaining:old.remaining, remaining2:r.remaining, planned:old.planned, planned2:r.planned})}
                  {routes(workspace, r.id) !== routes(after, r.id) && ' · ' + t('Suggestions changed')}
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
          {privateDrive ? t('I checked destinations and estimated travel. Request driver approval.') : t('I confirmed the change with the driver and every affected shelter.')}
        </label>
        <div className="dialog-actions">
          <Button disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !after || !confirmed}>
            {privateDrive ? t('Request approval') : t('Confirm change')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function Needs({ workspace, open, assign, inspect }) {
  return (
    <section className="panel breakdown">
      <h2>{t("What the drive needs")}</h2>
      <p>{t("Gaps use today’s available stock. Check pending returns before collecting more.")}</p>
      {(workspace.catalog?.items ?? ITEMS).map((item) => {
        const { gap, ready, help, pending } = totals(workspace, item);
        const batches = workspace.stock.filter((s) => s.item === item && s.quantity < 999 && !s.archived);
        return (
          <div className="item-line" key={item}>
            <strong>{t(item)}</strong>
            <Button disabled={!gap} onClick={() => open({ kind: 'draft', item })}>
              {t("{gap} more needed",{gap})}
            </Button>
            <Button disabled={!ready} onClick={() => assign(item)}>
              {t("{ready} ready to assign",{ready})}
            </Button>
            <Button disabled={!help} onClick={() => inspect(item, 'help')}>
              {tn(help, '{count} needs help', '{count} need help')}
            </Button>
            <Button disabled={!pending} onClick={() => inspect(item, 'returns')}>
              {t("{pending} awaiting return",{pending})}
            </Button>
            {gap > 0 && (
              <Button
                variant="quiet"
                disabled={!batches.length}
                title={batches.length ? t('Preview donation') : t('Add an eligible batch first')}
                onClick={() => open({ kind: 'preview', item })}
              >
                {t("What if we collect more?")}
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
      title={t('Collect {item}', { item: t(item).toLowerCase() })}
      description={t("Snapshot only. Copying records no donation.")}
      onClose={onClose}
    >
      <label>
        {t("Collection point (optional)")}
        <select value={point} onChange={(e) => setPoint(e.target.value)}>
          <option value="">{t("Leave out")}</option>
          {[...new Set(workspace.stock.filter((s) => !s.archived).map((s) => s.name))]
            .filter((n) => !/(https?:|#workspace=)/i.test(n))
            .map((n) => (
              <option key={n}>{n}</option>
            ))}
        </select>
      </label>
      {text ? (
        <CopyText key={text} label={t("Copy collection message")} text={text} />
      ) : (
        <p>{t("Current stock covers this need.")}</p>
      )}
    </Dialog>
  ) : (
    <Dialog
      title={t("What if we collect more?")}
      description={t('Preview only · {item} · Version {version}', { item: t(item), version: workspace.version })}
      onClose={onClose}
    >
      <form onSubmit={(e) => e.preventDefault()}>
        <label>
          {t("Existing batch")}
          <select
            value={batch?.id}
            onChange={(e) => {
              setPoint(e.target.value);
              setAmount('');
            }}
          >
            {batches.map((s, i) => (
              <option key={s.id} value={s.id}>
                {t('{name} · {area} · {quantity} logged · #{number}', { name: s.name, area: s.area, quantity: s.quantity, number: i + 1 })}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Extra {item} (1–{max})', { item: t(item).toLowerCase(), max: 999 - batch.quantity })}
          <input
            type="number"
            autoFocus
            min="1"
            max={999 - batch.quantity}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        {amount && !after && <ErrorMessage message={t("Enter a whole quantity within the batch limit.")} />}
        {after && (
          <div className="load" aria-live="polite">
            <strong>
              {t("Supply gap · {gap} → {gap2}",{gap:totals(workspace, item).gap, gap2:totals(after, item).gap})}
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
                    .join(', ') || t('None');
                return (
                  <div className="leg" key={r.id}>
                    {r.name}
                    <b>
                      {formatNumber(old.planned)} → {formatNumber(r.planned)} ({delta > 0 ? '+' : ''}
                      {formatNumber(delta)})
                    </b>
                    <small>
                      {t("{delivered} received · {reserved} reserved",{delivered:r.delivered, reserved:r.reserved})}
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
              {t("Checked")} <ScheduleTime at={workspace.checkedAt} />{t(". Log actual donations through New entry.")}
            </small>
          </div>
        )}
        <Button onClick={onClose}>{t("Close preview")}</Button>
      </form>
    </Dialog>
  );
}
