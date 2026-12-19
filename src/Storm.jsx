import { useRef, useState } from 'react';
import { getJson, ledgerPath } from './client.mjs';
import { t } from './i18n.mjs';
import { ErrorMessage } from './ui.jsx';

const TAPS = 25;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One claim, sent again with the same action ID when the answer was "busy" or never came. The server applies an
// action ID once, so a resend can never promise a blanket twice.
async function tap(id, body) {
  for (let attempt = 0; attempt <= 6; attempt++) {
    if (attempt) await wait(100 + Math.random() * 700);
    let response;
    try {
      response = await fetch(`/api/workspaces/${id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    } catch { continue; }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return 'yes';
    if (response.status === 409 && !data.retry) return 'no';
    if (![409, 429, 503, 500, 502, 504].includes(response.status)) return 'unsent';
  }
  return 'unsent';
}

// 25 simulated volunteers, one browser, one fresh copy of the story: 25 claims for one blanket each, all in the same
// moment, against 20 blankets. Only measured values are shown.
export function Storm() {
  const [marks, setMarks] = useState(Array(TAPS).fill('idle'));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const started = useRef(false);
  async function go() {
    if (started.current) return;
    started.current = true;
    setRunning(true);
    setError('');
    setResult(null);
    setMarks(Array(TAPS).fill('wait'));
    try {
      const created = await fetch('/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'story' }) });
      const drive = await created.json();
      if (!created.ok) throw new Error(drive.error ?? t('WarmRoute could not connect. Try again in a moment.'));
      const logged = drive.workspace.stock.find((lot) => lot.id === 'lot-blankets').quantity;
      const pickupBy = new Date(Date.now() + 30 * 60000).toISOString();
      const first = performance.now();
      const answers = await Promise.all(Array.from({ length: TAPS }, (_, i) => tap(drive.id, {
        id: crypto.randomUUID(), type: 'claim', stockId: 'lot-blankets', requestId: 'need-seva', quantity: 1, volunteer: `Volunteer ${i + 1}`, pickupBy,
      }).then((answer) => { setMarks((old) => old.map((mark, index) => (index === i ? answer : mark))); return answer; })));
      const ms = Math.round(performance.now() - first);
      const { ledger } = await getJson(ledgerPath(drive.id));
      const lot = ledger.tally.lots.find((entry) => entry.stockId === 'lot-blankets');
      setResult({ id: drive.id, ms, logged, accepted: answers.filter((a) => a === 'yes').length, refused: answers.filter((a) => a === 'no').length,
        unsent: answers.filter((a) => a === 'unsent').length, ok: ledger.tally.ok, counted: lot?.counted ?? 0,
        promised: Object.entries(lot?.holders ?? {}).filter(([account]) => account.startsWith('held:')).length });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setRunning(false);
      started.current = false;
    }
  }
  return (
    <section className="storm" aria-labelledby="storm-title" data-testid="storm">
      <h3 id="storm-title">{t('25 taps for 20 blankets')}</h3>
      <p className="muted">{t('These are 25 simulated volunteers sent by this browser, not people. Each asks for one blanket.')}</p>
      <ol className="storm-marks" aria-hidden="true">{marks.map((mark, i) => <li key={i} data-mark={mark}>{mark === 'yes' ? '✓' : mark === 'no' ? '✕' : mark === 'unsent' ? '?' : ''}</li>)}</ol>
      {result && <div role="status" data-testid="storm-result">
        <p><strong>{t('{taps} taps for {logged} blankets, sent at the same moment. {accepted} got one. {refused} were told none were left.', { taps: TAPS, logged: result.logged, accepted: result.accepted, refused: result.refused })}</strong></p>
        {result.unsent > 0 && <p>{t('{count} could not be sent and were not counted as refused.', { count: result.unsent })}</p>}
        <p>{result.ok ? t('{counted} of {logged} accounted for, each promised to a different volunteer ({promised}). Answered in {ms} ms.', { counted: result.counted, logged: result.logged, promised: result.promised, ms: result.ms })
          : t('The passbook and the count disagree. No stamp until it is fixed.')}</p>
        <a href={`/#workspace=${result.id}`} target="_blank" rel="noopener noreferrer">{t('Open that drive')}</a>
      </div>}
      <ErrorMessage message={error} />
      <button className="btn" type="button" data-testid="storm-go" disabled={running} onClick={go}>{running ? t('Sending…') : result ? t('Send them again') : t('Send 25 taps now')}</button>
    </section>
  );
}
