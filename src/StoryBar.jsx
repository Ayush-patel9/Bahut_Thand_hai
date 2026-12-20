import { useEffect, useRef, useState } from 'react';
import { FIRST, NAMES, SECOND, SECOND_JACKETS, STORY_JACKETS, STORY_LOT, storyPeople, storyRuns, storyStep } from './story.mjs';
import { t } from './i18n.mjs';
import { ErrorMessage } from './ui.jsx';

// The guided story, one button at a time. Every button makes real API calls; the text after it uses whatever the
// server answered (either volunteer may win the race). A failed step says which, and a step whose result is unknown
// is sent again with the same action IDs, so it can never apply twice.
export function StoryBar({ workspace, perform, refresh, tallyNow, onSkip, startOwn, openDare, busy }) {
  const step = storyStep(workspace);
  const { winner, other } = storyPeople(workspace);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  // A quick double tap must not answer the next step too (the next step can be the driver's yes), so the button
  // waits a moment each time the step changes.
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    setSettling(true);
    const timer = setTimeout(() => setSettling(false), 700);
    return () => clearTimeout(timer);
  }, [step]);
  const ids = useRef({});
  const idFor = (name) => (ids.current[name] ??= crypto.randomUUID());
  const seva = workspace.requests.find((r) => r.id === FIRST);
  const asha = workspace.requests.find((r) => r.id === SECOND);
  const [run] = storyRuns(workspace);

  const send = async (name, command) => {
    try {
      const state = await perform({ id: idFor(name), ...command });
      delete ids.current[name];
      return state;
    } catch (failure) {
      // A refusal is final for that ID; an unknown result keeps it so the retry is the same change.
      if (failure.status && failure.status < 500) delete ids.current[name];
      throw failure;
    }
  };
  const latest = async () => (await refresh()) ?? workspace;

  const actions = {
    1: async () => {
      const pickupBy = new Date(Date.parse(workspace.checkedAt) + 30 * 60000).toISOString();
      const claims = await Promise.allSettled(NAMES.map((volunteer) => send(`claim-${volunteer}`,
        { type: 'claim', stockId: STORY_LOT, requestId: FIRST, quantity: workspace.stock.find((l) => l.id === STORY_LOT).quantity, volunteer, pickupBy })));
      const state = await latest();
      const people = storyPeople(state);
      if (!people.winner) throw new Error(claims.find((c) => c.status === 'rejected')?.reason?.message ?? t('Neither claim went through. Try that step again.'));
      if (!state.pickups.some((p) => p.stockId === STORY_JACKETS && p.status !== 'released')) {
        await send('claim-jackets', { type: 'claim', stockId: STORY_JACKETS, requestId: SECOND_JACKETS, quantity: workspace.stock.find((l) => l.id === STORY_JACKETS).quantity, volunteer: people.other, pickupBy });
      }
    },
    2: () => send('collect', { type: 'collect', targetId: run.id }),
    3: async () => {
      let state = workspace;
      if (seva.quantity !== 12) state = await send('edit-seva', { type: 'edit-request', targetId: FIRST, quantity: 12, priority: seva.priority, planVersion: workspace.version });
      await send('propose', { type: 'revise-run', targetId: run.id, sourceTotal: 12, toRequestId: SECOND, confirmed: true, planVersion: state.version });
    },
    4: () => send('accept', { type: 'accept-plan', targetId: run.id, proposalId: run.proposal.id }),
    5: async () => {
      let state = workspace;
      for (const leg of storyRuns(state).filter((p) => p.status === 'in_transit')) {
        const second = leg.requestId === SECOND;
        state = await send(`deliver-${leg.id}`, { type: 'deliver', targetId: leg.id, received: second ? leg.quantity - 1 : leg.quantity, ...(second && { condition: 'Damaged' }) });
      }
    },
    6: async () => {
      let state = workspace;
      const short = storyRuns(state).find((p) => p.status === 'delivered' && p.unaccounted > 0);
      let report = (state.incidents ?? []).find((i) => i.stockId === STORY_LOT && i.status !== 'resolved');
      if (short && !report) {
        state = await send('report', { type: 'report-incident', targetId: short.id, kind: 'damaged', quantity: short.unaccounted, note: 'One blanket is torn.' });
        report = state.incidents.find((i) => i.stockId === STORY_LOT && i.status !== 'resolved');
      }
      if (report) await send('write-off', { type: 'resolve-incident', targetId: report.id, expectedStatus: report.status, writtenOff: report.quantity, note: 'Torn. Written off with a reason.' });
      await tallyNow();
    },
  };

  // Every number in the text is read from the drive, so the story never states a result that did not happen.
  const lot = workspace.stock.find((l) => l.id === STORY_LOT);
  const legs = storyRuns(workspace);
  const sum = (rows, pick) => rows.reduce((total, p) => total + pick(p), 0);
  const kept = sum(legs.filter((p) => p.requestId === FIRST && p.status === 'delivered'), (p) => p.received ?? p.quantity);
  const sent = sum(legs.filter((p) => p.requestId === SECOND && p.status === 'delivered'), (p) => p.received ?? p.quantity);
  const lost = sum(legs, (p) => p.writtenOff ?? 0);
  const loose = sum(legs.filter((p) => p.status === 'delivered'), (p) => p.unaccounted ?? 0);
  const jackets = workspace.stock.find((l) => l.id === STORY_JACKETS)?.quantity ?? 0;
  const texts = {
    1: [t('{count} blankets are at {point}. {shelter} asked for all {need} tonight.', { count: lot?.quantity ?? 0, point: lot?.name, shelter: seva?.name, need: seva?.quantity ?? 0 }), t('Let two volunteers tap Take')],
    2: [t('{winner} has them. {other} was offered the {count} jackets straight away.', { winner, other, count: jackets }), t('{winner} picks them up', { winner })],
    3: [t('{winner} is on the road with all {count}. {shelter} calls: another group reached them, {need} is enough.', { winner, count: run?.quantity ?? 0, shelter: seva?.name, need: 12 }),
      t('Ask {winner} to take {count} to {shelter}', { winner, count: Math.max(0, (run?.quantity ?? 0) - 12), shelter: asha?.name })],
    4: [t('The change is on {winner}’s phone. Nothing moves until they answer.', { winner }), t('{winner} says yes', { winner })],
    5: [t('Same bag, two stops.'), t('Both shelters count what arrived')],
    6: [loose === 1 ? t('{first} confirmed {kept}. {second} confirmed {sent}. One was torn.', { first: seva?.name, kept, second: asha?.name, sent })
      : t('{first} confirmed {kept}. {second} confirmed {sent}. {count} not accounted for.', { first: seva?.name, kept, second: asha?.name, sent, count: loose }), t('Write it off and tally')],
    7: [t('{count} left the shelf. {kept} + {sent} + {lost}. {shelter} still needs {short}.', { count: lot?.quantity ?? 0, kept, sent, lost, shelter: asha?.name, short: asha?.outstanding ?? 0 }), null],
  };
  const [text, label] = texts[step] ?? texts[7];
  const go = async () => {
    if (settling) return;
    setError('');
    setWorking(true);
    try { await actions[step](); }
    catch (failure) { setError(t('That step did not finish: {reason}', { reason: failure.message })); }
    finally { setWorking(false); }
  };
  return (
    <section className="story" aria-labelledby="story-title" data-step={step}>
      <div className="story-count" aria-hidden="true">{step < 7 ? t('{step} of 6', { step }) : '✓'}</div>
      <div className="story-text">
        <h2 id="story-title" className="sr-only">{t('The story')}</h2>
        <p data-testid="story-text" aria-live="polite">{text}</p>
        <ErrorMessage message={error} />
      </div>
      <div className="story-actions">
        {label && <button className="btn" type="button" data-testid="story-next" disabled={busy || working || settling} onClick={go}>{error ? t('Try that step again') : label}</button>}
        {!label && <>
          <button className="btn" type="button" data-testid="story-own" disabled={busy} onClick={startOwn}>{t('Start my own drive')}</button>
          <button className="btn alt" type="button" data-testid="story-dare" onClick={openDare}>{t('Try to make it lose a blanket')}</button>
        </>}
        {label && <button className="link-button" type="button" onClick={onSkip}>{t('Skip the story')}</button>}
      </div>
    </section>
  );
}
