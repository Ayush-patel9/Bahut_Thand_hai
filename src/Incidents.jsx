import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { CONDITIONS, INCIDENT_KINDS } from '../server/domain.mjs';
import { MAX_ACTIVE_INCIDENTS } from '../server/records.mjs';
import { MatchSummary } from './modals.jsx';
import { Button, Dialog, Empty, ErrorMessage, ItemIcon, Pill, Select, Timestamp } from './ui.jsx';
import { formatNumber, msg, t, tn } from './i18n.mjs';
import { units } from './tasks.mjs';

export const kindNames = { lost: msg('Lost'), damaged: msg('Damaged'), rejected: msg('Rejected'), missing: msg('Missing') };
const statusNames = { reported: msg('Reported'), investigating: msg('Investigating'), resolved: msg('Resolved') };
const statusTones = { reported: 'peach', investigating: 'purple', resolved: 'mint' };
const roleNames = { coordinator: msg('Coordinator'), shelter: msg('Shelter'), volunteer: msg('Volunteer'), demo: msg('Team member'), system: msg('System') };
const eventNames = { reported: msg('Reported'), investigating: msg('Investigation started'), resolved: msg('Resolved') };

export function ReceiptHistory({ pickup }) {
  const history = pickup.receiptHistory ?? [];
  const original = history[0]?.before ?? { received: pickup.received ?? pickup.quantity, condition: pickup.receiptCondition };
  return (
    <ol className="receipt-history" aria-label={t("Receipt history")}>
      <li><strong>{t("Original receipt")}</strong>
        <span>{t('{received} of {quantity} received · {condition}', { received: original.received, quantity: pickup.quantity, condition: t(original.condition ?? '') })}</span>
        <Timestamp at={pickup.receipt?.at ?? history[0]?.at ?? pickup.updatedAt} /></li>
      {history.map((entry) => (
        <li key={entry.id}><strong>{entry.kind === 'incident' ? t('Report resolved') : t('Corrected')}</strong>
          <span>{t("{received} → {received2} received",{received:entry.before.received, received2:entry.after.received})}
            {entry.before.condition !== entry.after.condition && <> · {t(entry.before.condition ?? '')} → {t(entry.after.condition ?? '')}</>}
            {' '}· “{entry.reason}” · {roleNames[entry.role] ? t(roleNames[entry.role]) : entry.role}</span>
          <Timestamp at={entry.at} /></li>
      ))}
    </ol>
  );
}

export function CorrectionDialog({ modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const maximum = pickup.quantity - (pickup.returned ?? 0) - (pickup.writtenOff ?? 0) - (pickup.disputed ?? 0);
  return (
    <Dialog title={t("Correct receipt")} description={t("The original receipt stays on record. Every change is added to its history.")} onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <ReceiptHistory pickup={pickup} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget.elements;
        submit({ type: 'correct-receipt', targetId: pickup.id, received: form.received.valueAsNumber, condition: form.condition.value,
          reason: form.reason.value, expectedRevision: pickup.receiptRevision }, msg('Receipt corrected. The original is kept in its history.'));
      }}>
        <div className="form-grid">
          <label>{t("Items the shelter accepted")}
            <input name="received" type="number" inputMode="numeric" required autoFocus min={0} max={maximum}
              defaultValue={pickup.received ?? pickup.quantity} aria-describedby="correction-hint" /></label>
          <label>{t("Inspection result")}
            <Select name="condition" defaultValue={pickup.receiptCondition}>{CONDITIONS.map((c) => <option key={c} value={c}>{t(c)}</option>)}</Select></label>
        </div>
        <label>{t("Reason for the correction")}
          <input name="reason" required minLength={3} maxLength={160} placeholder={t("e.g. Shelter recounted the bundle")} /></label>
        <p className="form-hint" id="correction-hint">
          {t("Up to {maximum} can be accepted because the rest is already returned, written off or in a report. Lowering the count puts items back into “still to account for” and reopens the shelter’s need. Stock changes only when items are physically returned.",{maximum})}</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : t('Save correction')}</Button></div>
      </form>
    </Dialog>
  );
}

export function ReportDialog({ modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const reportable = pickup.unaccounted - (pickup.disputed ?? 0);
  return (
    <Dialog title={t("Report a problem")} description={t("Describe items that did not arrive, arrived damaged or were rejected. A coordinator reviews every report.")} onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget.elements;
        submit({ type: 'report-incident', targetId: pickup.id, kind: form.kind.value, quantity: form.quantity.valueAsNumber, note: form.note.value },
          msg('Report filed. A coordinator will review it.'));
      }}>
        <div className="form-grid">
          <label>{t("What happened")}
            <Select name="kind" defaultValue="missing">{INCIDENT_KINDS.map((kind) => <option key={kind} value={kind}>{t(kindNames[kind])}</option>)}</Select></label>
          <label>{t("Items affected")}
            <input name="quantity" type="number" inputMode="numeric" required min={1} max={reportable} defaultValue={reportable} aria-describedby="report-hint" /></label>
        </div>
        <label>{t("Describe it")}
          <input name="note" required maxLength={160} autoFocus placeholder={t("e.g. Two bundles were wet on arrival")} /></label>
        <p className="form-hint" id="report-hint">{tn(reportable, '{count} item on this pickup can still be reported. Reports hold those items until a coordinator resolves them.', '{count} items on this pickup can still be reported. Reports hold those items until a coordinator resolves them.')}</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Sending…') : t('File report')}</Button></div>
      </form>
    </Dialog>
  );
}

export function ResolveDialog({ workspace, modal, onClose, submit, busy, error }) {
  const incident = workspace.incidents.find((entry) => entry.id === modal.incident.id) ?? modal.incident;
  const pickup = workspace.pickups.find((entry) => entry.id === incident.pickupId);
  const stock = workspace.stock.find((entry) => entry.id === incident.stockId);
  const request = workspace.requests.find((entry) => entry.id === incident.requestId);
  const [values, setValues] = useState({ returned: '', received: '', writtenOff: '' });
  const [confirmed, setConfirmed] = useState({ returned: false, received: false });
  const count = (key) => Math.max(0, Math.trunc(Number(values[key]) || 0));
  const stillMissing = incident.quantity - count('returned') - count('received') - count('writtenOff');
  const canReceive = pickup?.status === 'delivered';
  const field = (key, label, hint) => (
    <label>{label}
      <input type="number" inputMode="numeric" min={0} max={incident.quantity} value={values[key]} placeholder="0" aria-describedby={key + '-hint'}
        onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
      <span className="form-hint" id={key + '-hint'}>{hint}</span></label>
  );
  return (
    <Dialog title={t("Resolve report")} description={`${t(kindNames[incident.kind])} · ${units(incident.item, incident.quantity)} · “${incident.note}”`} onClose={onClose} busy={busy}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (stillMissing < 0) return;
        submit({ type: 'resolve-incident', targetId: incident.id, expectedStatus: incident.status, returned: count('returned'), received: count('received'),
          writtenOff: count('writtenOff'), stillMissing, note: event.currentTarget.elements.note.value,
          ...(count('returned') > 0 && { physicallyReturned: true }), ...(count('received') > 0 && { shelterConfirmed: true }) },
        msg('Report resolved. Stock and shelter demand are up to date.'));
      }}>
        <p className="form-hint">{t("Account for every reported item exactly once. Items you leave unassigned stay “still to account for”.")}</p>
        <div className="form-grid">
          {field('returned', t('Returned to the collection point'), t('Adds these to available stock.'))}
          {canReceive && field('received', t('Confirmed received by the shelter'), t('Counts toward the shelter’s delivered total.'))}
          {field('writtenOff', t('Written off (lost or unusable)'), t('Never added back to stock.'))}
        </div>
        <div className="load" role="status" aria-live="polite">
          <strong>{stillMissing < 0 ? t('{count} too many assigned', { count: -stillMissing }) : t('{count} still missing', { count: stillMissing })}</strong>
          <p className="delta">{t('{name}: available {available} → {after}', { name: stock?.name, available: stock?.available ?? 0, after: (stock?.available ?? 0) + count('returned') })}
            {' '}{t('· {name} still needs {remaining} → {after}', { name: request?.name, remaining: request?.remaining ?? 0, after: Math.max(0, (request?.remaining ?? 0) - count('received')) })}</p>
        </div>
        {count('returned') > 0 && <label className="confirm"><input type="checkbox" required checked={confirmed.returned}
          onChange={(event) => setConfirmed({ ...confirmed, returned: event.target.checked })} />{t("The returned items are physically back at the collection point.")}</label>}
        {count('received') > 0 && <label className="confirm"><input type="checkbox" required checked={confirmed.received}
          onChange={(event) => setConfirmed({ ...confirmed, received: event.target.checked })} />{t("The shelter confirmed it received these items.")}</label>}
        <label>{t("Resolution note")}
          <input name="note" required minLength={3} maxLength={160} placeholder={t("e.g. Driver returned two bundles on Friday")} /></label>
        <ErrorMessage message={stillMissing < 0 ? t('Assign no more than the reported quantity.') : error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={busy || stillMissing < 0}>{busy ? t('Saving…') : t('Resolve report')}</Button></div>
      </form>
    </Dialog>
  );
}

export function Incidents({ workspace, open, busy, investigate, archive }) {
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('All types');
  const manage = ['coordinator', 'demo'].includes(workspace.member.role);
  const stockById = new Map(workspace.stock.map((entry) => [entry.id, entry]));
  const requestsById = new Map(workspace.requests.map((entry) => [entry.id, entry]));
  const incidents = workspace.incidents ?? [];
  // Archived reports are resolved history: they leave the working list and the active cap but stay one filter away.
  const tally = (state) => incidents.filter((entry) => state === 'archived' ? entry.archivedAt : !entry.archivedAt && (state === 'all' || entry.status === state));
  const active = tally('all').length;
  const rows = tally(status).filter((entry) => kind === 'All types' || entry.kind === kind);
  const unresolved = incidents.filter((entry) => entry.status !== 'resolved');
  const held = unresolved.reduce((sum, entry) => sum + entry.quantity, 0);
  const writtenOff = workspace.stock.reduce((sum, entry) => sum + entry.writtenOff, 0);
  const missing = workspace.stock.reduce((sum, entry) => sum + entry.unaccounted, 0);
  return (
    <>
      <div className="view-heading">
        <div><h1>{t("Incidents")}</h1><p>{t("Lost, damaged, rejected and missing items from deliveries. File a report from a delivered pickup.")}</p></div>
      </div>
      <p className="delta incident-summary" role="status">{tn(held, '{count} item under review · {missing} still to account for · {writtenOff} written off.', '{count} items under review · {missing} still to account for · {writtenOff} written off.', { missing, writtenOff })}</p>
      <section className="panel records-panel" aria-label={t("Incident reports")}>
        <div className="records-toolbar">
          <div className="segmented" role="group" aria-label={t("Filter reports by status")}>
            {['all', 'reported', 'investigating', 'resolved', 'archived'].map((state) => (
              <button key={state} type="button" aria-pressed={status === state} className={status === state ? 'segment-on' : undefined}
                onClick={() => setStatus(state)}>{state === 'all' ? t('All active') : state === 'archived' ? t('Archived') : t(statusNames[state])} <span>{formatNumber(tally(state).length)}</span></button>
            ))}
          </div>
          <Select aria-label={t("Filter reports by type")} value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="All types">{t("All types")}</option>
            {INCIDENT_KINDS.map((value) => <option key={value} value={value}>{t(kindNames[value])}</option>)}
          </Select>
          <span className="record-count" role="status">{tn(rows.length, '{count} report', '{count} reports')}</span>
        </div>
        {manage && active >= MAX_ACTIVE_INCIDENTS && <p className="delta" role="status">
          {t("This drive has {active} active reports, its limit. Archive resolved reports to file new ones.",{active})}</p>}
        {rows.length ? (
          <ul className="records-list">
            {rows.map((entry) => {
              const source = stockById.get(entry.stockId);
              const request = requestsById.get(entry.requestId);
              const result = entry.resolution;
              const parts = result && [[result.returned, msg('{count} returned to stock')], [result.received, msg('{count} confirmed received')], [result.writtenOff, msg('{count} written off')], [result.stillMissing, msg('{count} still missing')]]
                .filter(([amount]) => amount > 0).map(([amount, label]) => t(label, { count: amount }));
              return (
                <li key={entry.id}>
                  <div className="record-row incident-row">
                    <ItemIcon item={entry.item} />
                    <div className="record-main">
                      <strong>{t(kindNames[entry.kind])} · {units(entry.item, entry.quantity)}</strong>
                      <span>#{entry.pickupId.slice(0, 8)} · {source?.name} <ArrowRight size={13} aria-hidden="true" /> {request?.name}</span>
                      <span>“{entry.note}”</span>
                      <span>{t('Reported by')} {roleNames[entry.reportedBy.role] ? t(roleNames[entry.reportedBy.role]) : entry.reportedBy.role} <Timestamp at={entry.reportedAt} /></span>
                      {result && <span>{parts.join(' · ')} · “{result.note}”</span>}
                      {entry.archivedAt && <span>{t("Archived")} <Timestamp at={entry.archivedAt} />{entry.archiveReason && <> · “{entry.archiveReason}”</>}</span>}
                      {result && <span>{t("Available stock {before} → {after} · {name} still needs {before2} → {after2}",{before:result.impact.stock.before, after:result.impact.stock.after, name:result.impact.request.name, before2:result.impact.request.before, after2:result.impact.request.after})}</span>}
                      <details className="incident-history">
                        <summary>{t("History ({length})",{length:entry.events.length})}</summary>
                        <ol>{entry.events.map((event) => (
                          <li key={event.id}><strong>{t(eventNames[event.type])}</strong> · {roleNames[event.role] ? t(roleNames[event.role]) : event.role}{event.note && <> · “{event.note}”</>} <Timestamp at={event.at} /></li>
                        ))}</ol>
                      </details>
                    </div>
                    <Pill tone={statusTones[entry.status]} dot>{t(statusNames[entry.status])}</Pill>
                    {manage && entry.status !== 'resolved' && <div className="pickup-actions">
                      {entry.status === 'reported' && <Button disabled={busy} onClick={() => investigate(entry)}>{t("Start investigating")}</Button>}
                      <Button variant="primary" disabled={busy} onClick={() => open({ kind: 'resolve', incident: entry })}>{t("Resolve")}</Button>
                    </div>}
                    {manage && entry.status === 'resolved' && archive && <div className="pickup-actions">
                      <Button disabled={busy} aria-label={t(entry.archivedAt ? 'Restore the {kind} report on #{id}' : 'Archive the {kind} report on #{id}', { kind: t(kindNames[entry.kind]).toLowerCase(), id: entry.pickupId.slice(0, 8) })}
                        onClick={() => archive(entry, !entry.archivedAt)}>{entry.archivedAt ? t('Restore') : t('Archive')}</Button>
                    </div>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <Empty title={incidents.length ? (status === 'archived' ? t('No archived reports') : t('No matching reports')) : t('No incident reports')}
          description={incidents.length ? t('Try another status or type.') : t('Reports appear here when items are lost, damaged, rejected or missing after a delivery.')} />}
      </section>
    </>
  );
}
