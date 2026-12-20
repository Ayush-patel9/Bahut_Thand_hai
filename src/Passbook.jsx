import { useEffect, useMemo, useState } from 'react';
import { getJson, ledgerPath } from './client.mjs';
import { passbookRows } from './passbook-text.mjs';
import { dateTime, formatNumber, t } from './i18n.mjs';
import { Button, ErrorMessage, Select } from './ui.jsx';

// Every line, for one lot at a time, with the shelf balance after each. Read from the passbook table, never from
// the activity list, and re-read whenever the drive's version changes.
export function usePassbook(id, version) {
  const [state, setState] = useState({ ledger: null, error: '' });
  useEffect(() => {
    let live = true;
    getJson(ledgerPath(id)).then(({ ledger }) => live && setState({ ledger, error: '' }))
      .catch((error) => live && setState((old) => ({ ...old, error: error.message })));
    return () => { live = false; };
  }, [id, version]);
  return state;
}

export function Passbook({ id, workspace, go }) {
  const { ledger, error } = usePassbook(id, workspace.version);
  const lots = workspace.stock.filter((lot) => !lot.archived);
  const [stockId, setStockId] = useState(lots[0]?.id ?? '');
  const [oldestFirst, setOldestFirst] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const lot = workspace.stock.find((entry) => entry.id === stockId) ?? lots[0];
  const rows = useMemo(() => (ledger && lot ? passbookRows(ledger.lines, lot.id) : []), [ledger, lot]);
  const shown = rows.filter((row) => quiet || !row.quiet);
  const ordered = oldestFirst ? shown : [...shown].reverse();
  const full = ['coordinator', 'demo'].includes(workspace.member?.role);
  const tally = ledger?.through === workspace.version && ledger.tally;
  return (
    <section className="sheet passbook" aria-labelledby="passbook-title">
      <h1 id="passbook-title">{t('Passbook')}</h1>
      <p className="muted">{t('Every change to the drive writes one line, in the same save as the change. Adding the lines up from the first one must give what the drive says now.')}</p>
      <ErrorMessage message={error} />
      {!lots.length && <p className="pb-empty"><strong>{t('Nothing on the shelf yet.')}</strong> {t('Log the first bag to start the passbook.')}</p>}
      {lot && <div className="pb-tools">
        <label>{t('Lot')}<Select value={lot.id} onChange={(event) => setStockId(event.target.value)}>
          {lots.map((entry) => <option key={entry.id} value={entry.id}>{t('{point} · {count} {item}', { point: entry.name, count: entry.quantity, item: t(entry.item).toLowerCase() })}</option>)}
        </Select></label>
        <Button onClick={() => setOldestFirst(!oldestFirst)} aria-pressed={oldestFirst}>{t('Oldest first')}</Button>
        <Button onClick={() => setQuiet(!quiet)} aria-pressed={quiet}>{t('Show changes that moved nothing')}</Button>
      </div>}
      {tally && tally.ok !== undefined && <p className={`pb-tally ${tally.ok === false ? 'pb-bad' : ''}`} role="status">
        {tally.ok === true && !full && t('The whole drive adds up. Only your lines are shown.')}
        {tally.ok === true && full && ((tally.lines ?? ledger.lines.length) === 1 ? t('The passbook adds up: {lines} line, through change {through}.', { lines: 1, through: tally.through }) : t('The passbook adds up: {lines} lines, through change {through}.', { lines: tally.lines ?? ledger.lines.length, through: tally.through }))}
        {tally.ok === false && t('The passbook and the count disagree. No stamp until it is fixed.')}
        {tally.ok === null && (tally.reason ?? t('This passbook cannot be added up from its first line.'))}
      </p>}
      {lot && ledger && <table className="pb">
        <caption>{t('{point}: {item}', { point: lot.name, item: t(lot.item) })}</caption>
        <thead><tr><th scope="col">{t('Time')}</th><th scope="col">{t('What happened')}</th><th scope="col" className="num">{t('Units')}</th>{full && <th scope="col" className="num left">{t('Left on the shelf')}</th>}</tr></thead>
        <tbody>
          {ordered.map((row) => <tr key={row.key} data-quiet={row.quiet ? '' : undefined}>
            <td><time dateTime={row.line.at}>{dateTime(row.line.at, { timeStyle: 'short' })}</time></td>
            <td>{row.text}</td>
            <td className="num">{row.units ? formatNumber(row.units) : '–'}</td>
            {full && <td className="num left">{formatNumber(row.shelf)}</td>}
          </tr>)}
          {!ordered.length && <tr><td colSpan={full ? 4 : 3}>{t('No lines for this lot yet.')}</td></tr>}
        </tbody>
      </table>}
      {go && <p className="pb-foot"><Button onClick={() => go('tonight')}>{t('Back to Tonight')}</Button></p>}
    </section>
  );
}
