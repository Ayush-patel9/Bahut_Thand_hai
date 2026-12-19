import { useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Download, FileUp, Tags, Trash2 } from 'lucide-react';
import { previewImport } from '../server/domain.mjs';
import { COLUMNS } from '../server/records.mjs';
import { Button, Dialog, ErrorMessage, Pill, Select } from './ui.jsx';
import { downloadCsv, downloadXlsx, readFileTable, tableToRows, templateTable, toCsv } from './importFile.mjs';

const KIND_LABEL = { stock: 'stock entries', requests: 'shelter requests' };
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
    catch (failure) { setParsed(null); setProblem(failure.message || 'This file could not be read.'); }
  }
  const reset = () => { setParsed(null); setProblem(''); };
  const ready = plan && !plan.blocked.length && plan.importable > 0 && (plan.errors === 0 || skipInvalid);
  const count = plan?.importable ?? 0;
  const usage = workspace.usage;
  const bytesAfter = usage ? usage.bytes + (plan?.estimatedBytes ?? 0) : 0;

  return (
    <Dialog title={`Import ${KIND_LABEL[kind]}`} description="Upload a CSV or Excel file. Nothing is saved until you confirm the preview." onClose={onClose} busy={busy}>
      {!parsed && <>
        <label>What are you importing?
          <Select aria-label="What are you importing?" value={kind} onChange={(event) => { setKind(event.target.value); reset(); }}>
            <option value="stock">Stock received at collection points</option>
            <option value="requests">Shelter requests</option>
          </Select>
        </label>
        <div className="import-templates">
          <strong>Start from a template</strong>
          <div className="directory-actions">
            <Button icon={Download} onClick={() => downloadCsv(kind, false)}>CSV template</Button>
            <Button icon={Download} onClick={() => downloadXlsx(kind, false).catch((failure) => setProblem(failure.message))}>Excel template</Button>
            <Button icon={Download} onClick={() => downloadCsv(kind, true)}>CSV with sample data</Button>
            <Button icon={Download} onClick={() => downloadXlsx(kind, true).catch((failure) => setProblem(failure.message))}>Excel with sample data</Button>
          </div>
        </div>
        <details className="import-columns">
          <summary>Columns this import understands</summary>
          <ul>{columns.map((column) => <li key={column.key}><b>{column.label}</b>{column.required ? ' (required)' : ' (optional)'}</li>)}</ul>
          <p>Items must be in this drive’s categories: {workspace.catalog.items.join(', ')}. {workspace.catalog.sized.join(', ')} need a size from: {workspace.catalog.sizes.join(', ')}. Times are read as India time. At most 200 rows per file.</p>
        </details>
        <input ref={input} className="sr-only" type="file" aria-label="Choose a CSV or Excel file" accept=".csv,.tsv,.txt,.xlsx" onChange={choose} />
        <div className="directory-actions">
          <Button variant="primary" icon={FileUp} onClick={() => input.current.click()}>Choose a file</Button>
          <Button onClick={() => load(templateTable(kind, { sample: true }), `sample-${kind}.csv`)}>Preview the sample data</Button>
        </div>
        <ErrorMessage message={problem || error} />
        <div className="dialog-actions"><Button onClick={onClose}>Cancel</Button></div>
      </>}

      {parsed && plan && <>
        <p className="import-file"><b>{fileName}</b> · {plan.total} {plan.total === 1 ? 'row' : 'rows'}{parsed.ignored.length > 0 && <> · ignored columns: {parsed.ignored.join(', ')}</>}</p>
        <div className="import-summary" role="status">
          <Pill tone="mint">{plan.ok} ready</Pill>
          <Pill tone={plan.errors ? 'red' : 'neutral'}>{plan.errors} with errors</Pill>
          <Pill tone={plan.duplicates ? 'peach' : 'neutral'}>{plan.duplicates} duplicates</Pill>
          <span>Room for {Math.max(0, plan.room.activeLimit - plan.room.active)} more {KIND_LABEL[kind]} ({plan.room.active} of {plan.room.activeLimit} in use)</span>
          {usage && <span>Storage {Math.round(bytesAfter / usage.limit * 100)}% after import</span>}
        </div>
        {plan.blocked.map((text) => <p key={text} className="form-error" role="alert">{text}</p>)}
        {usage && bytesAfter > usage.limit && <p className="form-error" role="alert">This import may take the workspace past its storage limit.</p>}
        <div className="import-table" tabIndex={0} aria-label="Import preview">
          <table>
            <thead><tr><th scope="col">Row</th><th scope="col">Status</th><th scope="col">{kind === 'stock' ? 'Collection point' : 'Shelter'}</th><th scope="col">Locality</th><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Notes</th></tr></thead>
            <tbody>
              {plan.rows.map((row) => {
                const source = parsed.rows.find((raw) => (raw._row ?? 0) === row.row) ?? parsed.rows[row.row - 2] ?? {};
                const e = row.entry ?? {};
                return <tr key={row.row} className={`import-${row.status}`}>
                  <td>{row.row}</td>
                  <td><Pill tone={row.status === 'ok' ? 'mint' : row.status === 'error' ? 'red' : 'peach'}>{row.status === 'ok' ? 'Ready' : row.status === 'error' ? 'Error' : allowDuplicates ? 'Duplicate · will add' : 'Duplicate · skipped'}</Pill></td>
                  <td>{e.name ?? source.name}</td><td>{e.area ?? source.area}</td><td>{[e.item ?? source.item, e.size ?? source.size].filter(Boolean).join(' ')}</td><td>{e.quantity ?? source.quantity}</td>
                  <td>{row.errors.length ? row.errors.join(' ') : row.duplicateOf ? (row.duplicateOf.row ? `Same as row ${row.duplicateOf.row}.` : `Already in your list${row.duplicateOf.archived ? ' (archived: restore it instead)' : ''}.`) : ''}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        {plan.errors > 0 && <label className="confirm"><input type="checkbox" checked={skipInvalid} onChange={(event) => setSkip(event.target.checked)} />Skip the {plan.errors} rows with errors and import the rest</label>}
        {plan.duplicates > 0 && <label className="confirm"><input type="checkbox" checked={allowDuplicates} onChange={(event) => setAllow(event.target.checked)} />Import duplicate rows anyway</label>}
        {plan.repeated && <label className="confirm"><input type="checkbox" checked={repeat} onChange={(event) => setRepeat(event.target.checked)} />I know this file was imported before. Import it again</label>}
        <ErrorMessage message={error} />
        <div className="dialog-actions">
          <Button onClick={reset} disabled={busy}>Choose another file</Button>
          <Button variant="primary" disabled={busy || !ready} onClick={() => submit({
            type: 'import-records', id: commandId.current, kind, fileName, rows: parsed.rows, skipInvalid, allowDuplicates, repeat,
          }, `Imported ${count} ${KIND_LABEL[kind]}.`)}>{busy ? 'Importing…' : `Import ${count} ${count === 1 ? 'row' : 'rows'}`}</Button>
        </div>
      </>}
      {parsed && !plan && <><p>No rows to import.</p><div className="dialog-actions"><Button onClick={reset}>Choose another file</Button></div></>}
    </Dialog>
  );
}

export function ArchiveDialog({ modal, onClose, submit, busy, error }) {
  const { entry, recordKind, restoring } = modal;
  return (
    <Dialog title={`${restoring ? 'Restore' : 'Archive'} ${entry.name}?`} onClose={onClose} busy={busy}
      description={restoring ? 'It will be offered for planning again.' : 'Archived entries leave the delivery plan and the working lists. Delivered receipts and history are kept, and you can restore it later. An entry with a live reservation, a collected load or an open incident cannot be archived.'}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const reason = event.currentTarget.elements.reason?.value.trim();
        submit({ type: restoring ? 'restore-record' : 'archive-record', kind: recordKind, targetId: entry.id, ...(reason && { reason }) },
          `${restoring ? 'Restored' : 'Archived'} ${entry.name}.`);
      }}>
        <p>{entry.name} · {entry.area} · {entry.item}{entry.size ? ' ' + entry.size : ''} · {entry.quantity} total</p>
        {!restoring && <label>Reason (optional)<input name="reason" maxLength={160} placeholder="e.g. Drive finished" /></label>}
        <ErrorMessage message={error} />
        <div className="dialog-actions">
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" icon={restoring ? ArchiveRestore : Archive} disabled={busy}>{restoring ? 'Restore' : 'Archive'}</Button>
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
    <Dialog title="Categories and sizes" description="Add the items your drive collects. Built-in categories stay. A category or size in use, even by an archived entry, cannot be removed." onClose={onClose} busy={busy}>
      <h3>Categories</h3>
      <ul className="catalog-list">
        {catalog.items.map((name) => {
          const custom = catalog.custom.items.find((entry) => entry.name === name);
          return <li key={name}><span>{name}{catalog.sized.includes(name) && <small> · needs a size</small>}</span>
            {custom ? <Button icon={Trash2} aria-label={`Remove category ${name}`} disabled={busy || used((entry) => entry.item === name)} onClick={() => change({ action: 'remove-item', name })}>Remove</Button> : <small>Built in</small>}</li>;
        })}
      </ul>
      <form className="catalog-form" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        change({ action: 'add-item', name: form.elements.category.value, sized: form.elements.sized.checked }).then((saved) => saved && form.reset());
      }}>
        <label>New category<input name="category" required maxLength={30} placeholder="e.g. Thermal socks" /></label>
        <label className="confirm"><input name="sized" type="checkbox" />Requires a size</label>
        <Button type="submit" disabled={busy || catalog.custom.items.length >= catalog.limits.items}>Add category</Button>
      </form>
      <h3>Sizes</h3>
      <ul className="catalog-chips">
        {catalog.sizes.map((name) => <li key={name}>{name}{catalog.custom.sizes.includes(name) && <button type="button" aria-label={`Remove size ${name}`} disabled={busy || used((entry) => entry.size === name)} onClick={() => change({ action: 'remove-size', name })}>×</button>}</li>)}
      </ul>
      <form className="catalog-form" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        change({ action: 'add-size', name: form.elements.size.value }).then((saved) => saved && form.reset());
      }}>
        <label>New size<input name="size" required maxLength={20} placeholder="e.g. Kids 6-8y" /></label>
        <Button type="submit" disabled={busy || catalog.custom.sizes.length >= catalog.limits.sizes}>Add size</Button>
      </form>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><Button variant="primary" onClick={onClose}>Done</Button></div>
    </Dialog>
  );
}

export function ImportHistory({ workspace, kind }) {
  const rows = (workspace.imports ?? []).filter((entry) => entry.kind === kind);
  if (!rows.length) return null;
  return (
    <details className="import-history">
      <summary>Import history ({rows.length})</summary>
      <ul>{rows.map((entry) => <li key={entry.id}>
        <b>{entry.fileName}</b> · {new Date(entry.at).toLocaleString()} · {entry.added} added ({entry.units} items)
        {entry.skipped > 0 && <> · {entry.skipped} skipped ({entry.invalid} errors, {entry.duplicates} duplicates)</>}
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
