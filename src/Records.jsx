import { useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Download, FileUp, Tags, Trash2 } from 'lucide-react';
import { previewImport } from '../server/domain.mjs';
import { COLUMNS } from '../server/records.mjs';
import { Button, Dialog, ErrorMessage, Pill, Select } from './ui.jsx';
import { downloadCsv, downloadXlsx, readFileTable, tableToRows, templateTable, toCsv } from './importFile.mjs';
import { dateTime, formatNumber, msg, t, tm, tn } from './i18n.mjs';

const KIND_LABEL = { stock: msg('stock entries'), requests: msg('shelter requests') };
// The preview runs the server's own rules against the workspace the browser already holds.
const stateOf = (workspace) => ({ ...workspace, catalog: workspace.catalog.custom, imports: workspace.imports ?? [] });

export function ImportDialog({ workspace, modal, onClose, submit, busy, error }) {
  const [kind, setKind] = useState(modal.which ?? 'stock');
  const [parsed, setParsed] = useState(null);
  const [fileName, setFileName] = useState('');
  const [problem, setProblem] = useState('');
  const [skipInvalid, setSkip] = useState(false);
  const [allowDuplicates, setAllow] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const commandId = useRef(crypto.randomUUID());
  const input = useRef(null);
  const columns = COLUMNS[kind];

  const plan = useMemo(() => parsed?.rows.length ? previewImport(stateOf(workspace), kind, parsed.rows, { allowDuplicates, repeat }) : null,
    [workspace, kind, parsed, allowDuplicates, repeat]);

  function load(table, name) {
    setProblem('');
    const result = tableToRows(kind, table);
    if (result.error) { setParsed(null); setProblem(result.error); return; }
    setParsed(result);
    setFileName(name);
    setSkip(false); setAllow(false); setRepeat(false);
    commandId.current = crypto.randomUUID();
  }
  async function choose(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try { load(await readFileTable(file), file.name); }
    catch (failure) { setParsed(null); setProblem(failure.message || msg('This file could not be read.')); }
  }
  const reset = () => { setParsed(null); setProblem(''); };
  const ready = plan && !plan.blocked.length && plan.importable > 0 && (plan.errors === 0 || skipInvalid);
  const count = plan?.importable ?? 0;
  const usage = workspace.usage;
  const bytesAfter = usage ? usage.bytes + (plan?.estimatedBytes ?? 0) : 0;

  return (
    <Dialog title={t(kind === 'stock' ? 'Import stock entries' : 'Import shelter requests')} description={t("Upload a CSV or Excel file. Nothing is saved until you confirm the preview.")} onClose={onClose} busy={busy}>
      {!parsed && <>
        <label>{t("What are you importing?")}
          <Select aria-label={t("What are you importing?")} value={kind} onChange={(event) => { setKind(event.target.value); reset(); }}>
            <option value="stock">{t("Stock received at collection points")}</option>
            <option value="requests">{t("Shelter requests")}</option>
          </Select>
        </label>
        <div className="import-templates">
          <strong>{t("Start from a template")}</strong>
          <div className="directory-actions">
            <Button icon={Download} onClick={() => downloadCsv(kind, false)}>{t("CSV template")}</Button>
            <Button icon={Download} onClick={() => downloadXlsx(kind, false).catch((failure) => setProblem(failure.message))}>{t("Excel template")}</Button>
            <Button icon={Download} onClick={() => downloadCsv(kind, true)}>{t("CSV with sample data")}</Button>
            <Button icon={Download} onClick={() => downloadXlsx(kind, true).catch((failure) => setProblem(failure.message))}>{t("Excel with sample data")}</Button>
          </div>
        </div>
        <details className="import-columns">
          <summary>{t("Columns this import understands")}</summary>
          <ul>{columns.map((column) => <li key={column.key}><b>{column.label}</b> {column.required ? t('(required)') : t('(optional)')}</li>)}</ul>
          <p>{t('Items must be in this drive’s categories: {items}. {sized} need a size from: {sizes}. Times are read as India time. At most 200 rows per file.', { items: workspace.catalog.items.map((name) => t(name)).join(', '), sized: workspace.catalog.sized.map((name) => t(name)).join(', '), sizes: workspace.catalog.sizes.map((name) => t(name)).join(', ') })}</p>
        </details>
        <input ref={input} className="sr-only" type="file" aria-label={t("Choose a CSV or Excel file")} accept=".csv,.tsv,.txt,.xlsx" onChange={choose} />
        <div className="directory-actions">
          <Button variant="primary" icon={FileUp} onClick={() => input.current.click()}>{t("Choose a file")}</Button>
          <Button onClick={() => load(templateTable(kind, { sample: true }), `sample-${kind}.csv`)}>{t("Preview the sample data")}</Button>
        </div>
        <ErrorMessage message={problem || error} />
        <div className="dialog-actions"><Button onClick={onClose}>{t("Cancel")}</Button></div>
      </>}

      {parsed && plan && <>
        <p className="import-file"><b>{fileName}</b> · {tn(plan.total, '{count} row', '{count} rows')}{parsed.ignored.length > 0 && <> {t('· ignored columns: {columns}', { columns: parsed.ignored.join(', ') })}</>}</p>
        <div className="import-summary" role="status">
          <Pill tone="mint">{t("{ok} ready",{ok:plan.ok})}</Pill>
          <Pill tone={plan.errors ? 'red' : 'neutral'}>{t("{errors} with errors",{errors:plan.errors})}</Pill>
          <Pill tone={plan.duplicates ? 'peach' : 'neutral'}>{t("{duplicates} duplicates",{duplicates:plan.duplicates})}</Pill>
          <span>{t('Room for {max} more {kind} ({active} of {activeLimit} in use)', { max: Math.max(0, plan.room.activeLimit - plan.room.active), kind: t(KIND_LABEL[kind]), active: plan.room.active, activeLimit: plan.room.activeLimit })}</span>
          {usage && <span>{t('Storage {percent}% after import', { percent: Math.round(bytesAfter / usage.limit * 100) })}</span>}
        </div>
        {plan.blocked.map((text) => <p key={text} className="form-error" role="alert">{tm(text)}</p>)}
        {usage && bytesAfter > usage.limit && <p className="form-error" role="alert">{t("This import may take the workspace past its storage limit.")}</p>}
        <div className="import-table" tabIndex={0} aria-label={t("Import preview")}>
          <table>
            <thead><tr><th scope="col">{t("Row")}</th><th scope="col">{t("Status")}</th><th scope="col">{kind === 'stock' ? t('Collection point') : t('Shelter')}</th><th scope="col">{t("Locality")}</th><th scope="col">{t("Item")}</th><th scope="col">{t("Qty")}</th><th scope="col">{t("Notes")}</th></tr></thead>
            <tbody>
              {plan.rows.map((row) => {
                const source = parsed.rows.find((raw) => (raw._row ?? 0) === row.row) ?? parsed.rows[row.row - 2] ?? {};
                const e = row.entry ?? {};
                return <tr key={row.row} className={`import-${row.status}`}>
                  <td>{row.row}</td>
                  <td><Pill tone={row.status === 'ok' ? 'mint' : row.status === 'error' ? 'red' : 'peach'}>{row.status === 'ok' ? t('Ready') : row.status === 'error' ? t('Error') : allowDuplicates ? t('Duplicate · will add') : t('Duplicate · skipped')}</Pill></td>
                  <td>{e.name ?? source.name}</td><td>{e.area ?? source.area}</td><td>{[e.item ?? source.item, e.size ?? source.size].filter(Boolean).map((part) => t(part)).join(' ')}</td><td>{e.quantity ?? source.quantity}</td>
                  <td>{row.errors.length ? row.errors.map((text) => tm(text)).join(' ') : row.duplicateOf ? (row.duplicateOf.row ? t('Same as row {row}.', { row: row.duplicateOf.row }) : row.duplicateOf.archived ? t('Already in your list (archived: restore it instead).') : t('Already in your list.')) : ''}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        {plan.errors > 0 && <label className="confirm"><input type="checkbox" checked={skipInvalid} onChange={(event) => setSkip(event.target.checked)} />{t("Skip the {errors} rows with errors and import the rest",{errors:plan.errors})}</label>}
        {plan.duplicates > 0 && <label className="confirm"><input type="checkbox" checked={allowDuplicates} onChange={(event) => setAllow(event.target.checked)} />{t("Import duplicate rows anyway")}</label>}
        {plan.repeated && <label className="confirm"><input type="checkbox" checked={repeat} onChange={(event) => setRepeat(event.target.checked)} />{t("I know this file was imported before. Import it again")}</label>}
        <ErrorMessage message={error} />
        <div className="dialog-actions">
          <Button onClick={reset} disabled={busy}>{t("Choose another file")}</Button>
          <Button variant="primary" disabled={busy || !ready} onClick={() => submit({
            type: 'import-records', id: commandId.current, kind, fileName, rows: parsed.rows, skipInvalid, allowDuplicates, repeat,
          }, t(kind === 'stock' ? 'Imported {count} stock entries.' : 'Imported {count} shelter requests.', { count }))}>{busy ? t('Importing…') : tn(count, 'Import {count} row', 'Import {count} rows')}</Button>
        </div>
      </>}
      {parsed && !plan && <><p>{t("No rows to import.")}</p><div className="dialog-actions"><Button onClick={reset}>{t("Choose another file")}</Button></div></>}
    </Dialog>
  );
}

export function ArchiveDialog({ modal, onClose, submit, busy, error }) {
  const { entry, recordKind, restoring } = modal;
  return (
    <Dialog title={t(restoring ? 'Restore {name}?' : 'Archive {name}?', { name: entry.name })} onClose={onClose} busy={busy}
      description={restoring ? t('It will be offered for planning again.') : t('Archived entries leave the delivery plan and the working lists. Delivered receipts and history are kept, and you can restore it later. An entry with a live reservation, a collected load or an open incident cannot be archived.')}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const reason = event.currentTarget.elements.reason?.value.trim();
        submit({ type: restoring ? 'restore-record' : 'archive-record', kind: recordKind, targetId: entry.id, ...(reason && { reason }) },
          t(restoring ? 'Restored {name}.' : 'Archived {name}.', { name: entry.name }));
      }}>
        <p>{entry.name} · {entry.area} · {t(entry.item)}{entry.size ? ' ' + t(entry.size) : ''} {t('· {quantity} total', { quantity: entry.quantity })}</p>
        {!restoring && <label>{t("Reason (optional)")}<input name="reason" maxLength={160} placeholder={t("e.g. Drive finished")} /></label>}
        <ErrorMessage message={error} />
        <div className="dialog-actions">
          <Button onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button type="submit" variant="primary" icon={restoring ? ArchiveRestore : Archive} disabled={busy}>{restoring ? t('Restore') : t('Archive')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function CatalogDialog({ workspace, onClose, perform }) {
  const { catalog } = workspace;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Each change is saved on its own and the dialog stays open for the next one.
  const change = async (fields) => {
    setBusy(true); setError('');
    try { await perform({ type: 'set-catalog', ...fields }); return true; }
    catch (failure) { setError(failure.message); return false; }
    finally { setBusy(false); }
  };
  const used = (test) => [...workspace.stock, ...workspace.requests].some(test);
  return (
    <Dialog title={t("Categories and sizes")} description={t("Add the items your drive collects. Built-in categories stay. A category or size in use, even by an archived entry, cannot be removed.")} onClose={onClose} busy={busy}>
      <h3>{t("Categories")}</h3>
      <ul className="catalog-list">
        {catalog.items.map((name) => {
          const custom = catalog.custom.items.find((entry) => entry.name === name);
          return <li key={name}><span>{t(name)}{catalog.sized.includes(name) && <small> {t("· needs a size")}</small>}</span>
            {custom ? <Button icon={Trash2} aria-label={t('Remove category {name}', { name })} disabled={busy || used((entry) => entry.item === name)} onClick={() => change({ action: 'remove-item', name })}>{t("Remove")}</Button> : <small>{t("Built in")}</small>}</li>;
        })}
      </ul>
      <form className="catalog-form" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        change({ action: 'add-item', name: form.elements.category.value, sized: form.elements.sized.checked }).then((saved) => saved && form.reset());
      }}>
        <label>{t("New category")}<input name="category" required maxLength={30} placeholder={t("e.g. Thermal socks")} /></label>
        <label className="confirm"><input name="sized" type="checkbox" />{t("Requires a size")}</label>
        <Button type="submit" disabled={busy || catalog.custom.items.length >= catalog.limits.items}>{t("Add category")}</Button>
      </form>
      <h3>{t("Sizes")}</h3>
      <ul className="catalog-chips">
        {catalog.sizes.map((name) => <li key={name}>{t(name)}{catalog.custom.sizes.includes(name) && <button type="button" aria-label={t('Remove size {name}', { name })} disabled={busy || used((entry) => entry.size === name)} onClick={() => change({ action: 'remove-size', name })}>×</button>}</li>)}
      </ul>
      <form className="catalog-form" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        change({ action: 'add-size', name: form.elements.size.value }).then((saved) => saved && form.reset());
      }}>
        <label>{t("New size")}<input name="size" required maxLength={20} placeholder={t("e.g. Kids 6-8y")} /></label>
        <Button type="submit" disabled={busy || catalog.custom.sizes.length >= catalog.limits.sizes}>{t("Add size")}</Button>
      </form>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><Button variant="primary" onClick={onClose}>{t("Done")}</Button></div>
    </Dialog>
  );
}

export function ImportHistory({ workspace, kind }) {
  const rows = (workspace.imports ?? []).filter((entry) => entry.kind === kind);
  if (!rows.length) return null;
  return (
    <details className="import-history">
      <summary>{t("Import history ({length})",{length:rows.length})}</summary>
      <ul>{rows.map((entry) => <li key={entry.id}>
        <b>{entry.fileName}</b> · {dateTime(entry.at)} {t('· {added} added ({units} items)', { added: entry.added, units: entry.units })}
        {entry.skipped > 0 && <> {t("· {skipped} skipped ({invalid} errors, {duplicates} duplicates)",{skipped:entry.skipped, invalid:entry.invalid, duplicates:entry.duplicates})}</>}
      </li>)}</ul>
    </details>
  );
}

// Offer the current list as a spreadsheet so records can be reviewed or reloaded elsewhere.
export function exportRecords(kind, workspace) {
  const header = COLUMNS[kind].map((column) => column.label);
  const rows = workspace[kind].filter((entry) => !entry.archived).map((entry) => COLUMNS[kind].map((column) => {
    if (column.key === 'latitude') return entry.mapPoint?.[0] ?? '';
    if (column.key === 'longitude') return entry.mapPoint?.[1] ?? '';
    if (column.key === 'inspected') return entry.inspected === false ? 'no' : 'yes';
    if (column.key === 'neededBy') return entry.neededBy ? new Date(Date.parse(entry.neededBy) + 5.5 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '';
    return entry[column.key] ?? '';
  }));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([toCsv([header, ...rows])], { type: 'text/csv;charset=utf-8' }));
  link.download = `warmroute-${kind}.csv`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
