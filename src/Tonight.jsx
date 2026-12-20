import { useEffect, useRef, useMemo, useState } from 'react';
import { Statement } from './Statement.jsx';
import { StoryBar } from './StoryBar.jsx';
import { RunCard } from './RunCard.jsx';
import { ReceiveCard } from './ReceiveCard.jsx';
import { busiestLots, statementRows, statementSentence } from './statement-rows.mjs';
import { passbookRows } from './passbook-text.mjs';
import { usePassbook } from './Passbook.jsx';
import { getJson, ledgerPath } from './client.mjs';
import { storyDrive } from './features.mjs';
import { followsStory } from './story.mjs';
import { dateTime, formatNumber, t } from './i18n.mjs';
import { ErrorMessage } from './ui.jsx';

const itemOf = (workspace, stockId) => t(workspace.stock.find((lot) => lot.id === stockId)?.item ?? 'Items').toLowerCase();
const shelterName = (workspace, id) => workspace.requests.find((r) => r.id === id)?.name ?? t('the shelter');
const rootOf = (p) => p.revision?.rootId ?? p.id;
// The drive's clean address: never an access key, even in a private drive.
export const driveLink = (id, extra = '') => `${location.origin}/#workspace=${encodeURIComponent(id)}${extra}`;
export const whatsApp = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

export function loadMessage(workspace, match, link) {
  const lot = workspace.stock.find((entry) => entry.id === match.stockId);
  const request = workspace.requests.find((r) => r.id === match.requestId);
  const values = { count: match.quantity, item: t(lot?.item ?? 'Items').toLowerCase(), shelter: request?.name, area: request?.area, point: lot?.name, pointArea: lot?.area, link };
  return request?.neededBy
    ? t('{count} {item} for {shelter}, {area}, needed by {time}. Pick up at {point}, {pointArea}. First to tap gets them: {link}', { ...values, time: dateTime(request.neededBy, { timeStyle: 'short' }) })
    : t('{count} {item} for {shelter}, {area}. Pick up at {point}, {pointArea}. First to tap gets them: {link}', values);
}

// At most three things that need a person, most urgent first (plan 8.8).
export function needsYou(workspace, now = new Date().toISOString()) {
  const items = [];
  const soon = new Date(Date.parse(now) + 60 * 60000).toISOString();
  for (const p of workspace.pickups) {
    if (p.missed) items.push({ key: `missed-${p.id}`, rank: 1, text: t('{name} missed the pickup for {shelter}.', { name: p.volunteer, shelter: shelterName(workspace, p.requestId) }),
      action: { label: t('Let someone else go'), command: { type: 'reopen', targetId: p.id } } });
  }
  for (const p of workspace.pickups) {
    if (p.proposal) items.push({ key: `change-${p.id}`, rank: 2, text: t('{name} has not answered the change of plan for the run to {shelter} yet.', { name: p.volunteer, shelter: shelterName(workspace, p.requestId) }),
      action: { label: t('Open run'), run: rootOf(p) } });
  }
  for (const p of workspace.pickups) {
    if (p.unaccounted > 0) items.push({ key: `missing-${p.id}`, rank: 3, text: t('{count} short at {shelter}, last with {name}.', { count: p.unaccounted, shelter: shelterName(workspace, p.requestId), name: p.volunteer }),
      action: { label: t('Open run'), run: rootOf(p) } });
  }
  for (const r of workspace.requests) {
    if (r.archived || r.stale || !r.outstanding) continue;
    const moving = workspace.pickups.some((p) => p.requestId === r.id && p.status === 'in_transit');
    if (r.neededBy && r.neededBy > now && r.neededBy <= soon && !moving) {
      items.push({ key: `due-${r.id}`, rank: 4, text: t('{shelter} is due {count} {item} by {time}, and nothing is on the road.', { shelter: r.name, count: r.outstanding, item: t(r.item).toLowerCase(), time: dateTime(r.neededBy, { timeStyle: 'short' }) }) });
    } else if (r.remaining > 0 && !workspace.matches.some((m) => m.requestId === r.id)) {
      items.push({ key: `short-${r.id}`, rank: 6, text: t('{shelter} still needs {count} {item}, and nothing is on the shelf for it.', { shelter: r.name, count: r.remaining, item: t(r.item).toLowerCase() }),
        share: t('{shelter}, {area} still needs {count} {item} tonight. If you have some, bring them to a WarmRoute collection point.', { shelter: r.name, area: r.area, count: r.remaining, item: t(r.item).toLowerCase() }) });
    }
  }
  return items.sort((a, b) => a.rank - b.rank).slice(0, 3);
}

export function Tonight({ id, workspace, go, open, perform, refresh, busy, startOwn, openDare }) {
  const role = workspace.member?.role;
  if (role === 'volunteer') return <VolunteerTonight id={id} workspace={workspace} go={go} open={open} perform={perform} busy={busy} />;
  if (role === 'shelter') return <ReceiveCard workspace={workspace} requestId={workspace.member.scope} perform={perform} busy={busy} />;
  return <CoordinatorTonight {...{ id, workspace, go, open, perform, refresh, busy, startOwn, openDare }} />;
}

function VolunteerTonight({ id, workspace, go, open, perform, busy }) {
  const mine = workspace.pickups.filter((p) => p.owner === workspace.member.actor && !['released', 'returned_to_source'].includes(p.status));
  const roots = [...new Set(mine.map(rootOf))];
  return (
    <div className="tonight-cards">
      {roots.map((root) => <RunCard key={root} id={id} workspace={workspace} runId={root} perform={perform} busy={busy} go={go} />)}
      {!roots.length && <Ready id={id} workspace={workspace} open={open} busy={busy} title={t('Nothing is promised to you yet')} />}
    </div>
  );
}

function CoordinatorTonight({ id, workspace, go, open, perform, refresh, busy, startOwn, openDare }) {
  const lots = useMemo(() => busiestLots(workspace.stock), [workspace.stock]);
  const [chosen, setChosen] = useState(null);
  const [tally, setTally] = useState(null);
  const [tallying, setTallying] = useState(false);
  const [skipped, setSkipped] = useState(() => localStorage.getItem('warmroute-story-skip-' + id) === '1');
  const lot = lots.find((entry) => entry.id === chosen) ?? lots[0];
  const rows = lot ? statementRows({ lot, holders: lot.holders, pickups: workspace.pickups, requests: workspace.requests }) : [];
  // A polite live region: screen readers hear the new sentence whenever the numbers change.
  const sentence = lot ? statementSentence(lot, rows) : '';

  async function tallyNow() {
    setTallying(true);
    try {
      const { ledger } = await getJson(ledgerPath(id));
      setTally({ ...ledger.tally, version: ledger.through, lines: ledger.lines.length });
    } catch (failure) {
      setTally({ ok: false, error: failure.message, version: workspace.version });
    } finally { setTallying(false); }
  }
  // The stamp belongs to the version it checked: any newer change takes it away until the next tally.
  const stamped = tally?.ok === true && tally.version === workspace.version;
  const counted = lot && tally?.lots?.find((entry) => entry.stockId === lot.id);
  // The story has at most one unsplit blanket run. A drive with more (the 25-tap dare's drive, or claims made by hand)
  // is no longer the story, so the bar would only misread it.
  const story = storyDrive(workspace) && !skipped &&
    followsStory(workspace);
  const stamp = useRef(null);
  useEffect(() => {
    if (stamped && matchMedia('(max-width: 640px)').matches) stamp.current?.scrollIntoView({ block: 'center' });
  }, [stamped, tally]);
  const ready = workspace.matches.length;

  const footer = (
    <>
      <button className="btn alt" type="button" data-testid="tally" disabled={tallying} onClick={tallyNow}>{tallying ? t('Adding it up…') : t('Tally now')}</button>
      {stamped && <div ref={stamp} className="stamp" data-fresh="" data-testid="stamp" role="status">
        <b lang="hi">हिसाब बराबर</b>
        <span>{t('Tallied, {counted} of {logged}', { counted: counted?.counted ?? lot.quantity, logged: lot.quantity })}</span>
        <small>{tally.lines === 1 ? t('{lines} passbook line', { lines: 1 }) : t('{lines} passbook lines', { lines: tally.lines })}</small>
      </div>}
      {tally && tally.ok === false && tally.version === workspace.version && <p className="tally-bad" role="alert">
        {tally.error ?? t('The passbook and the count disagree. No stamp until it is fixed.')}{tally.problems?.[0] && <> {t('First problem at line {version}: {reason}', { version: tally.problems[0].version, reason: tally.problems[0].reason })}</>}</p>}
      {tally && tally.ok === null && tally.version === workspace.version && <p className="tally-bad" role="status">{tally.reason}</p>}
    </>
  );

  return (
    <div className="tonight">
      <h1 className="sr-only">{t('Tonight')}</h1>
      <p className="sr-only" aria-live="polite">{sentence}</p>
      {story && <StoryBar workspace={workspace} perform={perform} refresh={refresh} tallyNow={tallyNow} busy={busy} startOwn={startOwn} openDare={openDare}
        onSkip={() => { localStorage.setItem('warmroute-story-skip-' + id, '1'); setSkipped(true); }} />}
      {workspace.variant === 'own' && <p className="own-note">{t('Anyone with this link can edit. Don’t enter phone numbers or full names.')}</p>}
      <div className="tonight-grid">
        <div>
          {lot ? <Statement title={t('Where the {count} {item} are', { count: lot.quantity, item: t(lot.item).toLowerCase() })}
            subtitle={t('{point}, {area}', { point: lot.name, area: lot.area })} logged={lot.quantity} rows={rows} footer={footer} />
            : <section className="st"><h2>{t('Nothing on the shelf yet.')}</h2><p className="st-sub">{t('Log the first bag to start the passbook.')}</p>
              {['coordinator', 'demo'].includes(workspace.member?.role) && <button className="btn" type="button" onClick={() => open({ kind: 'stock' })}>{t('Log stock')}</button>}</section>}
          {lots.length > 1 && <div className="also">
            <h2>{t('Also tonight')}</h2>
            <ul>{lots.filter((entry) => entry.id !== lot.id).map((entry) => {
              const away = Object.entries(entry.holders).filter(([account]) => account !== 'shelf').reduce((sum, [, units]) => sum + units, 0);
              return <li key={entry.id}><button type="button" className="link-button" onClick={() => setChosen(entry.id)}>
                {t('{count} {item} at {point}', { count: entry.quantity, item: t(entry.item).toLowerCase(), point: entry.name })}</button>
                <span className="muted"> · {away ? t('{count} away from the shelf', { count: away }) : t('all on the shelf')}</span></li>;
            })}</ul>
          </div>}
        </div>
        <div className="tonight-side">
          <NeedsYou workspace={workspace} go={go} perform={perform} busy={busy} />
          {ready > 0 && <Ready id={id} workspace={workspace} open={open} busy={busy} title={t('Ready to go out')} more={() => go(workspace.variant ? 'shelf' : 'overview')} />}
          {lot && <PassbookPreview id={id} workspace={workspace} lot={lot} go={go} />}
        </div>
      </div>
    </div>
  );
}

function NeedsYou({ workspace, go, perform, busy }) {
  const items = needsYou(workspace);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  return (
    <section className="side-block" aria-labelledby="needs-title">
      <h2 id="needs-title">{t('Needs you')}</h2>
      {!items.length && <p className="muted">{t('Nothing needs you right now. This page updates by itself.')}</p>}
      <ul className="needs">{items.map((item) => <li key={item.key}>
        <span>{item.text}</span>
        {item.action?.command && <button className="btn alt small" type="button" disabled={busy}
          onClick={() => perform(item.action.command).catch((failure) => setError(failure.message))}>{item.action.label}</button>}
        {item.action?.run && <button className="btn alt small" type="button" onClick={() => go('run', item.action.run)}>{item.action.label}</button>}
        {item.share && <span className="share-row">
          <a className="btn alt small" href={`https://wa.me/?text=${encodeURIComponent(item.share)}`} target="_blank" rel="noopener noreferrer">{t('Share on WhatsApp')}</a>
          <button className="link-button" type="button" onClick={() => navigator.clipboard?.writeText(item.share).then(() => setCopied(item.key), () => {})}>{copied === item.key ? t('Copied') : t('Copy message')}</button>
        </span>}
      </li>)}</ul>
      <ErrorMessage message={error} />
    </section>
  );
}

function Ready({ id, workspace, open, busy, title, more }) {
  const matches = workspace.matches.slice(0, 3);
  const point = (id) => workspace.stock.find((lot) => lot.id === id);
  return (
    <section className="side-block" aria-labelledby="ready-title">
      <h2 id="ready-title">{title}</h2>
      {!matches.length && <p className="muted">{t('Nothing is waiting right now. This page updates by itself.')}</p>}
      <ul className="ready">{matches.map((match) => <li key={match.stockId + match.requestId}>
        <span><strong>{t('{count} {item} for {shelter}', { count: match.quantity, item: t(point(match.stockId)?.item ?? 'Items').toLowerCase(), shelter: shelterName(workspace, match.requestId) })}</strong>
          <small>{t('From {point}', { point: point(match.stockId)?.name })} · <a className="text-link" href={whatsApp(loadMessage(workspace, match, driveLink(id)))} target="_blank" rel="noopener noreferrer">{t('Share on WhatsApp')}</a></small></span>
        <button className="btn small" type="button" disabled={busy}
          onClick={() => open({ kind: 'claim', match: { ...match, source: point(match.stockId), request: workspace.requests.find((r) => r.id === match.requestId) } })}>{t('Take')}</button>
      </li>)}</ul>
      {more && workspace.matches.length > 3 && <button className="link-button" type="button" onClick={more}>{t('See all')}</button>}
    </section>
  );
}

function PassbookPreview({ id, workspace, lot, go }) {
  const { ledger } = usePassbook(id, workspace.version);
  const rows = ledger ? passbookRows(ledger.lines, lot.id).filter((row) => !row.quiet).slice(-3).reverse() : [];
  return (
    <section className="side-block" aria-labelledby="preview-title">
      <h2 id="preview-title">{t('Passbook')}</h2>
      <table className="pb compact">
        <caption className="sr-only">{t('Latest passbook lines for {point}', { point: lot.name })}</caption>
        <thead><tr><th scope="col">{t('Time')}</th><th scope="col">{t('What happened')}</th><th scope="col" className="num">{t('Units')}</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key}><td>{dateTime(row.line.at, { timeStyle: 'short' })}</td><td>{row.text}</td><td className="num">{formatNumber(row.units)}</td></tr>)}</tbody>
      </table>
      <button className="link-button" type="button" onClick={() => go('passbook')}>{t('See the whole passbook')}</button>
    </section>
  );
}
