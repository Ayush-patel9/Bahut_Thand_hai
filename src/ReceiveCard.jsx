import { useState } from 'react';
import { t } from './i18n.mjs';
import { ErrorMessage } from './ui.jsx';
import { CONDITIONS } from '../server/domain.mjs';

// What is arriving at one shelter, with the count set to what was sent. The person at the door changes it if it
// is wrong, says what is wrong, and confirms. Nothing is assumed delivered until they do.
export function ReceiveCard({ workspace, requestId, perform, busy }) {
  const request = workspace.requests.find((r) => r.id === requestId);
  const arriving = workspace.pickups.filter((p) => p.requestId === requestId && p.status === 'in_transit');
  const received = workspace.pickups.filter((p) => p.requestId === requestId && p.status === 'delivered');
  const privateDrive = workspace.member?.role !== 'demo';
  if (!request) return <section className="run" data-testid="receive-card"><div className="run-top"><h1>{t('This shelter is not in the drive.')}</h1></div></section>;
  return (
    <section className="run" aria-labelledby="receive-title" data-testid="receive-card">
      <div className="run-top">
        <p>{request.name}</p>
        <h1 id="receive-title">{arriving.length ? t('Count what arrives') : t('Nothing is on the way right now.')}</h1>
      </div>
      <div className="run-body">
        {arriving.map((p) => <Arrival key={p.id + '-' + p.quantity + '-' + p.surplus} workspace={workspace} pickup={p} perform={perform} busy={busy} privateDrive={privateDrive} />)}
        {received.length > 0 && <div className="received">
          <h2>{t('Confirmed here')}</h2>
          <ul>{received.map((p) => <li key={p.id}>{t('{count} from {name}', { count: p.received ?? p.quantity, name: p.volunteer })}{p.unaccounted > 0 && <> · {t('{count} not accounted for', { count: p.unaccounted })}</>}</li>)}</ul>
        </div>}
      </div>
    </section>
  );
}

function Arrival({ workspace, pickup, perform, busy, privateDrive }) {
  const limit = pickup.quantity - (pickup.surplus ?? 0);
  const [count, setCount] = useState(String(limit));
  const [condition, setCondition] = useState('Usable');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const lot = workspace.stock.find((entry) => entry.id === pickup.stockId);
  const number = Number(count);
  const valid = count !== '' && Number.isInteger(number) && number >= 0 && number <= limit;
  const short = valid && number < limit;
  const confirm = async () => {
    setError('');
    if (!valid) { setError(t('Enter a number from 0 to {count}.', { count: limit })); return; }
    try {
      await perform({ type: 'deliver', targetId: pickup.id, received: number, condition: number < pickup.quantity && condition === 'Usable' ? 'Other' : condition,
        planVersion: workspace.version, ...(privateDrive && { handoff: code.replace(/[^0-9a-f]/gi, '').toLowerCase() }) });
    } catch (failure) { setError(failure.message); }
  };
  if (pickup.proposal) return <div className="arrival"><p><strong>{t('{name} is bringing {count} {item}', { name: pickup.volunteer, count: pickup.quantity, item: t(lot?.item ?? 'Items').toLowerCase() })}</strong></p><p className="muted">{t('The plan for this load is changing. Wait for the driver to answer.')}</p></div>;
  return (
    <div className="arrival">
      <p className="arrival-head"><strong>{t('{name} has brought {count} {item}', { name: pickup.volunteer, count: pickup.quantity, item: t(lot?.item ?? 'Items').toLowerCase() })}</strong></p>
      {limit < pickup.quantity && <p className="run-note">{t('Confirm up to {count}. The driver takes the rest back.', { count: limit })}</p>}
      <label className="field">{t('How many did you count?')}
        <input data-testid="receive-count" inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value.trim())} aria-describedby={`out-of-${pickup.id}`} />
        <small id={`out-of-${pickup.id}`}>{t('Out of {count} sent', { count: pickup.quantity })}</small>
      </label>
      {short && <label className="field">{t('What is wrong with the rest?')}
        <select value={condition} onChange={(event) => setCondition(event.target.value)}>
          {CONDITIONS.map((option) => <option key={option} value={option}>{t(option)}</option>)}
        </select>
      </label>}
      {privateDrive && <label className="field">{t('Code from the driver’s phone')}<input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" /></label>}
      <ErrorMessage message={error} />
      <button className="btn" type="button" data-testid="receive-confirm" disabled={busy || !valid} onClick={confirm}>{t('Confirm {count} received', { count: valid ? number : limit })}</button>
    </div>
  );
}
