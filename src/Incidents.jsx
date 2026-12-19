import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { CONDITIONS, INCIDENT_KINDS } from '../server/domain.mjs';
import { MAX_ACTIVE_INCIDENTS } from '../server/records.mjs';
import { MatchSummary } from './modals.jsx';
import { Button, Dialog, Empty, ErrorMessage, ItemIcon, Pill, Select, Timestamp } from './ui.jsx';

export const kindNames = { lost: 'Lost', damaged: 'Damaged', rejected: 'Rejected', missing: 'Missing' };
const statusNames = { reported: 'Reported', investigating: 'Investigating', resolved: 'Resolved' };
const statusTones = { reported: 'peach', investigating: 'purple', resolved: 'mint' };
const roleNames = { coordinator: 'Coordinator', shelter: 'Shelter', volunteer: 'Volunteer', demo: 'Team member', system: 'System' };
const eventNames = { reported: 'Reported', investigating: 'Investigation started', resolved: 'Resolved' };
const units = (item, count) => `${count} ${(count === 1 ? item.slice(0, -1) : item).toLowerCase()}`;

export function ReceiptHistory({ pickup }) {
  const history = pickup.receiptHistory ?? [];
  const original = history[0]?.before ?? { received: pickup.received ?? pickup.quantity, condition: pickup.receiptCondition };
  return (
    <ol className="receipt-history" aria-label="Receipt history">
      <li><strong>Original receipt</strong>
        <span>{original.received} of {pickup.quantity} received · {original.condition}</span>
        <Timestamp at={pickup.receipt?.at ?? history[0]?.at ?? pickup.updatedAt} /></li>
      {history.map((entry) => (
        <li key={entry.id}><strong>{entry.kind === 'incident' ? 'Report resolved' : 'Corrected'}</strong>
          <span>{entry.before.received} → {entry.after.received} received
            {entry.before.condition !== entry.after.condition && <> · {entry.before.condition} → {entry.after.condition}</>}
            {' '}· “{entry.reason}” · {roleNames[entry.role] ?? entry.role}</span>
          <Timestamp at={entry.at} /></li>
      ))}
    </ol>
  );
}

export function CorrectionDialog({ modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const maximum = pickup.quantity - (pickup.returned ?? 0) - (pickup.writtenOff ?? 0) - (pickup.disputed ?? 0);
  return (
    <Dialog title="Correct receipt" description="The original receipt stays on record. Every change is added to its history." onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <ReceiptHistory pickup={pickup} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget.elements;
        submit({ type: 'correct-receipt', targetId: pickup.id, received: form.received.valueAsNumber, condition: form.condition.value,
          reason: form.reason.value, expectedRevision: pickup.receiptRevision }, 'Receipt corrected. The original is kept in its history.');
      }}>
        <div className="form-grid">
          <label>Items the shelter accepted
            <input name="received" type="number" inputMode="numeric" required autoFocus min={0} max={maximum}
              defaultValue={pickup.received ?? pickup.quantity} aria-describedby="correction-hint" /></label>
          <label>Inspection result
            <Select name="condition" defaultValue={pickup.receiptCondition}>{CONDITIONS.map((c) => <option key={c}>{c}</option>)}</Select></label>
        </div>
        <label>Reason for the correction
          <input name="reason" required minLength={3} maxLength={160} placeholder="e.g. Shelter recounted the bundle" /></label>
        <p className="form-hint" id="correction-hint">
          Up to {maximum} can be accepted because the rest is already returned, written off or in a report. Lowering the count puts items back
          into “still to account for” and reopens the shelter’s need. Stock changes only when items are physically returned.</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save correction'}</Button></div>
      </form>
    </Dialog>
  );
}

export function ReportDialog({ modal, onClose, submit, busy, error }) {
  const { pickup, match } = modal;
  const reportable = pickup.unaccounted - (pickup.disputed ?? 0);
  return (
    <Dialog title="Report a problem" description="Describe items that did not arrive, arrived damaged or were rejected. A coordinator reviews every report." onClose={onClose} busy={busy}>
      <MatchSummary match={match} />
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget.elements;
        submit({ type: 'report-incident', targetId: pickup.id, kind: form.kind.value, quantity: form.quantity.valueAsNumber, note: form.note.value },
          'Report filed. A coordinator will review it.');
      }}>
        <div className="form-grid">
          <label>What happened
            <Select name="kind" defaultValue="missing">{INCIDENT_KINDS.map((kind) => <option key={kind} value={kind}>{kindNames[kind]}</option>)}</Select></label>
          <label>Items affected
            <input name="quantity" type="number" inputMode="numeric" required min={1} max={reportable} defaultValue={reportable} aria-describedby="report-hint" /></label>
        </div>
        <label>Describe it
          <input name="note" required maxLength={160} autoFocus placeholder="e.g. Two bundles were wet on arrival" /></label>
        <p className="form-hint" id="report-hint">{reportable} {reportable === 1 ? 'item' : 'items'} on this pickup can still be reported. Reports hold those items until a coordinator resolves them.</p>
        <ErrorMessage message={error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Sending…' : 'File report'}</Button></div>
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
    <Dialog title="Resolve report" description={`${kindNames[incident.kind]} · ${units(incident.item, incident.quantity)} · “${incident.note}”`} onClose={onClose} busy={busy}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (stillMissing < 0) return;
        submit({ type: 'resolve-incident', targetId: incident.id, expectedStatus: incident.status, returned: count('returned'), received: count('received'),
          writtenOff: count('writtenOff'), stillMissing, note: event.currentTarget.elements.note.value,
          ...(count('returned') > 0 && { physicallyReturned: true }), ...(count('received') > 0 && { shelterConfirmed: true }) },
        'Report resolved. Stock and shelter demand are up to date.');
      }}>
        <p className="form-hint">Account for every reported item exactly once. Items you leave unassigned stay “still to account for”.</p>
        <div className="form-grid">
          {field('returned', 'Returned to the collection point', 'Adds these to available stock.')}
          {canReceive && field('received', 'Confirmed received by the shelter', 'Counts toward the shelter’s delivered total.')}
          {field('writtenOff', 'Written off (lost or unusable)', 'Never added back to stock.')}
        </div>
        <div className="load" role="status" aria-live="polite">
          <strong>{stillMissing < 0 ? `${-stillMissing} too many assigned` : `${stillMissing} still missing`}</strong>
          <p className="delta">{stock?.name}: available {stock?.available} → {(stock?.available ?? 0) + count('returned')}
            {' '}· {request?.name} still needs {request?.remaining} → {Math.max(0, (request?.remaining ?? 0) - count('received'))}</p>
        </div>
        {count('returned') > 0 && <label className="confirm"><input type="checkbox" required checked={confirmed.returned}
          onChange={(event) => setConfirmed({ ...confirmed, returned: event.target.checked })} />The returned items are physically back at the collection point.</label>}
        {count('received') > 0 && <label className="confirm"><input type="checkbox" required checked={confirmed.received}
          onChange={(event) => setConfirmed({ ...confirmed, received: event.target.checked })} />The shelter confirmed it received these items.</label>}
        <label>Resolution note
          <input name="note" required minLength={3} maxLength={160} placeholder="e.g. Driver returned two bundles on Friday" /></label>
        <ErrorMessage message={stillMissing < 0 ? 'Assign no more than the reported quantity.' : error} />
        <div className="dialog-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || stillMissing < 0}>{busy ? 'Saving…' : 'Resolve report'}</Button></div>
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
        <div><h1>Incidents</h1><p>Lost, damaged, rejected and missing items from deliveries. File a report from a delivered pickup.</p></div>
      </div>
      <p className="delta incident-summary" role="status">{held} {held === 1 ? 'item' : 'items'} under review · {missing} still to account for · {writtenOff} written off.</p>
      <section className="panel records-panel" aria-label="Incident reports">
        <div className="records-toolbar">
          <div className="segmented" role="group" aria-label="Filter reports by status">
            {['all', 'reported', 'investigating', 'resolved', 'archived'].map((state) => (
              <button key={state} type="button" aria-pressed={status === state} className={status === state ? 'segment-on' : undefined}
                onClick={() => setStatus(state)}>{state === 'all' ? 'All active' : state === 'archived' ? 'Archived' : statusNames[state]} <span>{tally(state).length}</span></button>
            ))}
          </div>
          <Select aria-label="Filter reports by type" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option>All types</option>
            {INCIDENT_KINDS.map((value) => <option key={value} value={value}>{kindNames[value]}</option>)}
          </Select>
          <span className="record-count">{rows.length} {rows.length === 1 ? 'report' : 'reports'}</span>
        </div>
        {manage && active >= MAX_ACTIVE_INCIDENTS && <p className="delta" role="status">
          This drive has {active} active reports, its limit. Archive resolved reports to file new ones.</p>}
        {rows.length ? (
          <ul className="records-list">
            {rows.map((entry) => {
              const source = stockById.get(entry.stockId);
              const request = requestsById.get(entry.requestId);
              const result = entry.resolution;
              const parts = result && [[result.returned, 'returned to stock'], [result.received, 'confirmed received'], [result.writtenOff, 'written off'], [result.stillMissing, 'still missing']]
                .filter(([amount]) => amount > 0).map(([amount, label]) => `${amount} ${label}`);
              return (
                <li key={entry.id}>
                  <div className="record-row incident-row">
                    <ItemIcon item={entry.item} />
                    <div className="record-main">
                      <strong>{kindNames[entry.kind]} · {units(entry.item, entry.quantity)}</strong>
                      <span>#{entry.pickupId.slice(0, 8)} · {source?.name} <ArrowRight size={13} aria-hidden="true" /> {request?.name}</span>
                      <span>“{entry.note}”</span>
                      <span>Reported by {roleNames[entry.reportedBy.role] ?? entry.reportedBy.role} <Timestamp at={entry.reportedAt} /></span>
                      {result && <span>{parts.join(' · ')} · “{result.note}”</span>}
                      {entry.archivedAt && <span>Archived <Timestamp at={entry.archivedAt} />{entry.archiveReason && <> · “{entry.archiveReason}”</>}</span>}
                      {result && <span>Available stock {result.impact.stock.before} → {result.impact.stock.after} · {result.impact.request.name} still needs {result.impact.request.before} → {result.impact.request.after}</span>}
                      <details className="incident-history">
                        <summary>History ({entry.events.length})</summary>
                        <ol>{entry.events.map((event) => (
                          <li key={event.id}><strong>{eventNames[event.type]}</strong> · {roleNames[event.role] ?? event.role}{event.note && <> · “{event.note}”</>} <Timestamp at={event.at} /></li>
                        ))}</ol>
                      </details>
                    </div>
                    <Pill tone={statusTones[entry.status]} dot>{statusNames[entry.status]}</Pill>
                    {manage && entry.status !== 'resolved' && <div className="pickup-actions">
                      {entry.status === 'reported' && <Button disabled={busy} onClick={() => investigate(entry)}>Start investigating</Button>}
                      <Button variant="primary" disabled={busy} onClick={() => open({ kind: 'resolve', incident: entry })}>Resolve</Button>
                    </div>}
                    {manage && entry.status === 'resolved' && archive && <div className="pickup-actions">
                      <Button disabled={busy} aria-label={`${entry.archivedAt ? 'Restore' : 'Archive'} the ${kindNames[entry.kind].toLowerCase()} report on #${entry.pickupId.slice(0, 8)}`}
                        onClick={() => archive(entry, !entry.archivedAt)}>{entry.archivedAt ? 'Restore' : 'Archive'}</Button>
                    </div>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <Empty title={incidents.length ? (status === 'archived' ? 'No archived reports' : 'No matching reports') : 'No incident reports'}
          description={incidents.length ? 'Try another status or type.' : 'Reports appear here when items are lost, damaged, rejected or missing after a delivery.'} />}
      </section>
    </>
  );
}
