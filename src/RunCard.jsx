import { useEffect, useRef, useState } from 'react';
import { savedName } from './client.mjs';
import { dateTime, formatNumber, getLanguage, t, translate } from './i18n.mjs';
import { announce, chooseVoice, setVoice, voiceAfterTap, voiceOn } from './voice.mjs';
import { ErrorMessage } from './ui.jsx';

// One run on a phone: one headline, one main action, one way out. It follows the run through a change of plan,
// because the new legs keep the first pickup as their root.
export function runFamily(workspace, runId) {
  return workspace.pickups.filter((p) => p.id === runId || p.revision?.rootId === runId);
}

export function runState(workspace, runId) {
  const family = runFamily(workspace, runId);
  const live = family.filter((p) => p.status !== 'released');
  if (workspace.member?.role === 'volunteer' && live.some(p => p.owner !== workspace.member.actor)) return { kind: 'gone', legs: [] };
  if (live.length === 1 && live[0].status === 'open') return { kind: 'released', legs: live };
  if (!family.length) return { kind: 'gone', legs: [] };
  if (!live.length) return { kind: 'released', legs: family };
  if (live.length === 1 && live[0].proposal) return { kind: 'change', legs: live };
  if (live.some((p) => p.status === 'claimed')) return { kind: live.some((p) => p.missed) ? 'late' : 'claimed', legs: live };
  if (live.some((p) => p.status === 'in_transit')) return { kind: 'road', legs: live };
  if (live.some((p) => p.unaccounted > 0)) return { kind: 'missing', legs: live };
  return { kind: 'done', legs: live };
}

const item = (workspace, p) => t(workspace.stock.find((lot) => lot.id === p.stockId)?.item ?? 'Items').toLowerCase();
const shelterOf = (workspace, id) => workspace.requests.find((r) => r.id === id);
const pointOf = (workspace, p) => workspace.stock.find((lot) => lot.id === p.stockId);
const time = (at) => at ? dateTime(at, { timeStyle: 'short' }) : null;

export function RunCard({ id, workspace, runId, perform, busy, go }) {
  const [error, setError] = useState('');
  const [count, setCount] = useState(null);
  const [handing, setHanding] = useState(null);
  const { kind, legs } = runState(workspace, runId);
  const name = legs[0]?.volunteer || savedName(id);
  const [voice, setVoiceState] = useState(voiceOn);
  const [hasVoice, setHasVoice] = useState(true);
  const waiting = useRef(null);
  waiting.current = kind === 'change' ? legs[0].proposal.id : null;
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') { setHasVoice(false); return undefined; }
    const check = () => setHasVoice(!!chooseVoice(speechSynthesis.getVoices()));
    check();
    speechSynthesis.addEventListener?.('voiceschanged', check);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', check);
  }, []);
  // A change is read aloud once per proposal, even across reloads, and once more after 20 s without an answer.
  const latest = useRef(null);
  latest.current = { workspace, legs };
  const proposalId = kind === 'change' ? legs[0].proposal.id : null;
  useEffect(() => {
    if (!proposalId || !voice || sessionStorage.getItem('warmroute-spoken-' + proposalId)) return undefined;
    sessionStorage.setItem('warmroute-spoken-' + proposalId, '1');
    const { workspace: drive, legs: [run] } = latest.current;
    const leg = (type) => run.proposal.legs?.find((entry) => entry.leg === type);
    const lot = drive.stock.find((entry) => entry.id === run.stockId);
    return announce({
      shelter: shelterOf(drive, run.requestId)?.name, keep: leg('keep')?.quantity, item: (lot?.item ?? 'items').toLowerCase(),
      itemHi: translate('hi', lot?.item ?? 'Items'), second: shelterOf(drive, leg('send')?.requestId)?.name, send: leg('send')?.quantity,
      back: leg('back')?.quantity, point: lot?.name,
    }, () => waiting.current === proposalId);
  }, [proposalId, voice]);
  const run = async (command) => {
    setError('');
    try { await perform(command); } catch (failure) { setError(failure.message); }
  };
  const first = legs[0];
  const input = count?.id === first?.id && count?.promised === first?.quantity ? count?.value : String(first?.quantity);
  const counted = Number(input);
  const collecting = ['claimed', 'late'].includes(kind);
  const valid = !collecting || (input !== '' && Number.isInteger(counted) && counted >= 0 && counted <= first.quantity);
  const units = legs.reduce((sum, p) => sum + p.quantity, 0);
  const things = first ? item(workspace, first) : '';
  const shelter = first && shelterOf(workspace, first.requestId);
  let headline, lines = [], main = null, second = null, note = null;
  switch (kind) {
    case 'gone':
    case 'released':
      headline = kind === 'gone' ? t('This run is not in the drive any more.') : t('This run was released.');
      main = { label: t('See tonight'), testid: 'run-main', onClick: () => go('tonight') };
      break;
    case 'claimed':
    case 'late': {
      const point = pointOf(workspace, first);
      headline = kind === 'late' ? t('Still going?') : t('Take {count} {item} to {shelter}', { count: units, item: things, shelter: shelter?.name });
      lines = [{ n: units, title: point?.name, detail: first.pickupBy ? t('Pick up by {time}', { time: time(first.pickupBy) }) : t('Pick up when you can') }];
      if (!valid) note = t('Enter a number from 0 to {count}.', { count: first.quantity });
      else if (counted < first.quantity) note = t('{count} not found at pickup', { count: first.quantity - counted });
      main = { label: counted === 0 ? t('Report an empty shelf') : t('I’ve picked them up'), testid: 'run-main', onClick: () => { voiceAfterTap(); setVoiceState(voiceOn()); return run({ type: 'collect', counted, targetId: first.id, planVersion: workspace.version }); } };
      second = { label: kind === 'late' ? t('Let someone else go') : t('I can’t go'), testid: 'run-second', onClick: () => run({ type: 'release', targetId: first.id }) };
      break;
    }
    case 'change': {
      const legsAfter = first.proposal.legs ?? [];
      const keep = legsAfter.find((leg) => leg.leg === 'keep');
      headline = keep
        ? t('{shelter} needs {count} now, not {before}', { shelter: shelter?.name, count: keep.quantity, before: first.quantity })
        : t('{shelter} no longer needs this load', { shelter: shelter?.name });
      lines = legsAfter.map((leg) => {
        const target = shelterOf(workspace, leg.requestId);
        return { n: leg.quantity, title: leg.leg === 'back' ? t('Back to {point}', { point: pointOf(workspace, first)?.name }) : target?.name,
          detail: leg.leg === 'back' ? t('Return what is left') : target?.neededBy ? t('{area}, by {time}', { area: target.area, time: time(target.neededBy) }) : target?.area };
      });
      note = t('You are still carrying all {count}. Nothing changes until you answer.', { count: first.quantity });
      main = { label: legsAfter.length > 1 ? t('Yes, I’ll do both stops') : t('Yes, I’ll do it'), testid: 'run-main',
        onClick: () => run({ type: 'accept-plan', targetId: first.id, proposalId: first.proposal.id }) };
      second = { label: t('I can’t, tell the coordinator'), testid: 'run-second', onClick: () => run({ type: 'decline-plan', targetId: first.id, proposalId: first.proposal.id }) };
      break;
    }
    case 'road': {
      const moving = legs.filter((p) => p.status === 'in_transit');
      const handover = p => p.quantity - (p.surplus ?? 0);
      const stop = moving.find((p) => p.id === handing) ?? null;
      const excess = moving.find(p => p.surplus > 0);
      const guidance = excess && t('Leave up to {keep} at {shelter}. Bring the other {back} back to {point}.', {
        keep: excess.quantity - excess.surplus, shelter: shelterOf(workspace, excess.requestId)?.name,
        back: excess.surplus, point: pointOf(workspace, excess)?.name,
      });
      if (stop) {
        const at = shelterOf(workspace, stop.requestId);
        headline = t('Hand over at {shelter}', { shelter: at?.name });
        lines = [{ n: handover(stop), title: t('{count} {item}', { count: handover(stop), item: things }), detail: t('Let the person at the door count them and confirm on their phone.') }];
        if (stop.handoff) note = t('Show this code at the door: {code}', { code: stop.handoff.match(/.{1,4}/g).join('-') });
        main = { label: t('They’ve counted'), testid: 'run-main', onClick: async () => { setHanding(null); } };
        second = { label: t('Back to my run'), testid: 'run-second', onClick: () => setHanding(null) };
      } else {
        headline = moving.length > 1 ? t('Same bag, two stops') : t('Take {count} to {shelter}', { count: handover(moving[0]), shelter: shelterOf(workspace, moving[0].requestId)?.name });
        lines = moving.map((p) => {
          const at = shelterOf(workspace, p.requestId);
          return { n: handover(p), title: at?.name, detail: at?.neededBy ? t('{area}, by {time}', { area: at.area, time: time(at.neededBy) }) : at?.area };
        });
        main = { label: moving.length > 1 ? t('Hand over at {shelter}', { shelter: shelterOf(workspace, moving[0].requestId)?.name }) : t('Hand over'), testid: 'run-main', onClick: () => setHanding(moving[0].id) };
        second = { label: t('See the passbook'), testid: 'run-second', onClick: () => go('passbook') };
      }
      if (guidance) note = [guidance, note].filter(Boolean).join(' ');
      break;
    }
    case 'missing': {
      const short = legs.filter((p) => p.unaccounted > 0);
      const count = short.reduce((sum, p) => sum + p.unaccounted, 0);
      headline = t('{count} {item} not accounted for', { count, item: count === 1 && getLanguage() === 'en' ? things.replace(/s$/, '') : things });
      lines = short.map((p) => ({ n: p.unaccounted, title: shelterOf(workspace, p.requestId)?.name, detail: t('Received {received} of {quantity}', { received: p.received ?? p.quantity, quantity: p.quantity }) }));
      note = short.some(p => p.returnExpected || p.status === 'return_due')
        ? t('Bring the remaining items back to the collection point. Record the return when they arrive.')
        : t('It stays on the books, last with you, until it is explained.');
      main = { label: t('See the passbook'), testid: 'run-main', onClick: () => go('passbook') };
      second = { label: t('See tonight'), testid: 'run-second', onClick: () => go('tonight') };
      break;
    }
    default: {
      const delivered = legs.reduce((sum, p) => sum + (p.status === 'delivered' ? p.received ?? p.quantity : 0), 0);
      headline = t('Done. {count} {item} delivered.', { count: delivered, item: things });
      main = { label: t('Take another run'), testid: 'run-main', onClick: () => go('tonight') };
      second = { label: t('See the passbook'), testid: 'run-second', onClick: () => go('passbook') };
    }
  }
  return (
    <article className="run" aria-labelledby="run-title" data-testid="run-card" data-state={kind}>
      <div className="run-top">
        <p>{name ? t('Your run, {name}', { name }) : t('Your run')}</p>
        <h1 id="run-title">{headline}</h1>
      </div>
      <div className="run-body">
        {lines.map((line, index) => <div className="drop" key={index}><b>{formatNumber(line.n)}</b><div><strong>{line.title}</strong>{line.detail && <span>{line.detail}</span>}</div></div>)}
        {collecting && <label className="pickup-count">{t('How many did you count?')}
          <input type="number" inputMode="numeric" min="0" max={first.quantity} value={input} data-testid="pickup-count"
            onChange={e => setCount({ id: first.id, promised: first.quantity, value: e.target.value })} />
        </label>}
        {note && <p className="run-note">{note}</p>}
        <ErrorMessage message={error} />
      </div>
      <div className="run-act">
        {['claimed', 'late', 'road', 'change'].includes(kind) && !first.revision && (kind === 'change' || !first.surplus) && <a className="run-share" target="_blank" rel="noopener noreferrer"
          href={`https://wa.me/?text=${encodeURIComponent(t('Your run: {count} {item} from {point} to {shelter}. Open it here: {link}', {
            count: units, item: things, point: pointOf(workspace, first)?.name, shelter: shelter?.name,
            link: `${location.origin}/#workspace=${encodeURIComponent(id)}&run=${encodeURIComponent(runId)}` }))}`}>{t('Send this run on WhatsApp')}</a>}
        {['road', 'change'].includes(kind) && (hasVoice
          ? <button className="run-voice" type="button" aria-pressed={voice} onClick={() => { setVoice(!voice); setVoiceState(!voice); if (voice) speechSynthesis.cancel(); }}>{t('Read changes aloud')}</button>
          : <p className="run-voice muted">{t('No voice on this phone')}</p>)}
        {main && <button className="btn" type="button" data-testid={main.testid} disabled={busy || !valid} onClick={main.onClick}>{main.label}</button>}
        {second && <button className="btn alt" type="button" data-testid={second.testid} disabled={busy} onClick={second.onClick}>{second.label}</button>}
      </div>
    </article>
  );
}
