// Bulk imports, archive and restore, item catalog and workspace title.
// Everything here runs inside `applyCommand`, on a clone of the stored workspace: if any rule fails the clone is thrown away,
// so a failed import or archive leaves every balance exactly as it was. `importPlan` is shared with the browser so the
// preview shows precisely what the server will decide.
import { ITEMS, MAX_CUSTOM_ITEMS, MAX_CUSTOM_SIZES, SIZES, itemsOf, sizedOf, sizesOf } from './catalog.mjs';

export const MAX_IMPORT_ROWS = 200;
export const MAX_ACTIVE_RECORDS = 60;
export const MAX_TOTAL_RECORDS = 120;
export const MAX_IMPORTS = 20;
// Resolved incident reports can be archived so they stop counting toward the active cap. Archived reports are kept whole
// (they are the audit trail), so a separate total ceiling keeps the single stored document inside its storage guard.
export const MAX_ACTIVE_INCIDENTS = 20;
export const MAX_TOTAL_INCIDENTS = 40;
export const STORAGE_LIMIT_BYTES = 350000;
const ROW_BYTES = { stock: 260, requests: 380 };
const LIVE_STATUSES = ['claimed', 'open', 'in_transit', 'return_due'];

export const COLUMNS = {
  stock: [
    { key: 'name', label: 'Collection point', required: true, example: 'Community Hall' },
    { key: 'area', label: 'Locality', required: true, example: 'Lajpat Nagar' },
    { key: 'item', label: 'Item', required: true, example: 'Blankets' },
    { key: 'size', label: 'Size', required: false, example: '' },
    { key: 'quantity', label: 'Quantity', required: true, example: '40' },
    { key: 'inspected', label: 'Inspected (yes/no)', required: false, example: 'yes' },
    { key: 'latitude', label: 'Latitude', required: false, example: '28.57' },
    { key: 'longitude', label: 'Longitude', required: false, example: '77.24' },
  ],
  requests: [
    { key: 'name', label: 'Shelter', required: true, example: 'Yamuna Night Shelter' },
    { key: 'area', label: 'Locality', required: true, example: 'Kashmere Gate' },
    { key: 'item', label: 'Item', required: true, example: 'Jackets' },
    { key: 'size', label: 'Size', required: false, example: 'Adult M' },
    { key: 'quantity', label: 'Quantity', required: true, example: '30' },
    { key: 'priority', label: 'Priority (Urgent/High/Normal)', required: false, example: 'High' },
    { key: 'neededBy', label: 'Needed by (IST, YYYY-MM-DD HH:mm)', required: false, example: '2026-12-21 18:00' },
    { key: 'latitude', label: 'Latitude', required: false, example: '28.67' },
    { key: 'longitude', label: 'Longitude', required: false, example: '77.23' },
  ],
};

const ALIASES = {
  name: ['name', 'collectionpoint', 'depot', 'location', 'source', 'point', 'shelter', 'sheltername'],
  area: ['area', 'locality', 'neighbourhood', 'neighborhood', 'ward'],
  item: ['item', 'category', 'itemcategory'],
  size: ['size', 'itemsize'],
  quantity: ['quantity', 'qty', 'count', 'units', 'number'],
  inspected: ['inspected', 'inspectedyesno', 'checked'],
  priority: ['priority', 'priorityurgenthighnormal', 'urgency'],
  neededBy: ['neededby', 'neededbyistyyyymmddhhmm', 'deadline', 'deliverby', 'needby'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lon', 'lng', 'long'],
};
const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Match a spreadsheet's header row to the canonical columns. Unknown columns are reported, not guessed at.
export function mapHeaders(kind, headers) {
  const wanted = COLUMNS[kind];
  if (!wanted) return { columns: [], missing: [], ignored: [], error: 'Choose stock or requests.' };
  const columns = [];
  const ignored = [];
  const seen = new Set();
  headers.forEach((header, index) => {
    const key = wanted.find((column) => ALIASES[column.key].includes(squash(header)))?.key;
    if (key && !seen.has(key)) { seen.add(key); columns.push({ index, key, header }); }
    else if (String(header ?? '').trim()) ignored.push(String(header).trim());
  });
  const missing = wanted.filter((column) => column.required && !seen.has(column.key)).map((column) => column.label);
  return { columns, missing, ignored };
}

// A tiny, stable, non-cryptographic hash: enough to spot the same file being imported twice.
function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}
const text = (value) => (value === null || value === undefined ? '' : typeof value === 'object' ? '\u0000' : String(value).trim());

export function fingerprint(kind, rows) {
  const keys = COLUMNS[kind].map((column) => column.key);
  return hash(JSON.stringify([kind, (Array.isArray(rows) ? rows : []).map((row) => keys.map((key) => text(row?.[key]).toLowerCase()))]));
}

const FORMULA = /^[=+@]|^-(?![\d.])/;
// "2026-12-21 18:00" is read as Indian Standard Time, the zone the rest of the app works in.
function realDate(year, month, day, hour, minute) {
  const [y, m, d, h, min] = [year, month, day, hour, minute].map(Number);
  if (h > 23 || min > 59 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function parseTime(value, now) {
  const raw = text(value);
  if (!raw) return null;
  let parts = null;
  let iso = null;
  let match;
  if ((match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/))) parts = [match[1], match[2], match[3], match[4], match[5]];
  else if ((match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/))) parts = [match[3], match[2], match[1], match[4], match[5]];
  else if ((match = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/))) {
    if (realDate(match[1], match[2], match[3], match[4], match[5])) iso = raw;
  }
  if (parts) {
    const [year, month, day, hour = '23', minute = '59'] = parts;
    // Date.parse rolls 31/02 over into March, so a typo would silently become a different deadline.
    if (realDate(year, month, day, hour, minute)) iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute}:00+05:30`;
  }
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) throw new Error('Use a real date like 2026-12-21 18:00 (IST).');
  const result = new Date(ms).toISOString();
  if (result <= now) throw new Error('The deadline has already passed.');
  return result;
}

function rowEntry(kind, raw, state, now, tools) {
  const errors = [];
  const attempt = (label, run) => { try { return run(); } catch (error) { errors.push(error.message ?? String(error)); return undefined; } };
  const label = kind === 'stock' ? 'Collection point' : 'Shelter';
  const noFormula = (value, what) => { if (FORMULA.test(value)) throw new Error(`${what} cannot start with = + - or @.`); return value; };
  const entry = {};
  entry.name = attempt('name', () => noFormula(tools.cleanText(text(raw.name), label, 80), label));
  entry.area = attempt('area', () => noFormula(tools.cleanText(text(raw.area), 'Locality', 60), 'Locality'));
  const items = itemsOf(state);
  entry.item = attempt('item', () => {
    const found = items.find((name) => name.toLowerCase() === text(raw.item).toLowerCase());
    if (!found) throw new Error(`Item “${text(raw.item).slice(0, 30)}” is not in this drive’s categories (${items.join(', ')}).`);
    return found;
  });
  const sizeText = text(raw.size);
  if (entry.item && sizedOf(state).includes(entry.item)) {
    entry.size = attempt('size', () => {
      const found = sizesOf(state).find((name) => name.toLowerCase() === sizeText.toLowerCase());
      if (!found) throw new Error(sizeText ? `Size “${sizeText.slice(0, 20)}” is not available (${sizesOf(state).join(', ')}).` : `${entry.item} need a size.`);
      return found;
    });
  } else if (entry.item && sizeText) errors.push(`${entry.item} do not use sizes. Leave Size empty.`);
  entry.quantity = attempt('quantity', () => {
    const value = text(raw.quantity);
    if (!/^\d{1,3}$/.test(value) || Number(value) < 1) throw new Error('Quantity must be a whole number from 1 to 999.');
    return Number(value);
  });
  const lat = text(raw.latitude), lon = text(raw.longitude);
  if (lat || lon) {
    attempt('map', () => {
      const point = [Number(lat), Number(lon)];
      if (!lat || !lon || !point.every(Number.isFinite) || Math.abs(point[0]) > 85 || Math.abs(point[1]) > 180) throw new Error('Give both latitude (−85 to 85) and longitude (−180 to 180), or neither.');
      entry.mapPoint = point.map((n) => Number(n.toFixed(2)));
    });
  }
  if (kind === 'stock') {
    const answer = text(raw.inspected).toLowerCase();
    if (['yes', 'y', 'true', '1'].includes(answer)) entry.inspected = true;
    else if (['', 'no', 'n', 'false', '0'].includes(answer)) entry.inspected = false;
    else errors.push('Inspected must be yes or no.');
  } else {
    entry.priority = attempt('priority', () => {
      const value = text(raw.priority);
      const found = tools.PRIORITIES.find((name) => name.toLowerCase() === value.toLowerCase());
      if (!value) return 'Normal';
      if (!found) throw new Error('Priority must be Urgent, High or Normal.');
      return found;
    });
    entry.neededBy = attempt('neededBy', () => parseTime(raw.neededBy, now));
  }
  return { errors, entry };
}

const dupKey = (kind, entry) => JSON.stringify([entry.name, entry.area, entry.item, entry.size ?? '', entry.quantity,
  kind === 'requests' ? entry.neededBy ?? '' : ''].map((part) => typeof part === 'string' ? part.trim().toLowerCase() : part));

export function importPlan(state, kind, rows, options, now, tools) {
  const blocked = [];
  if (!COLUMNS[kind]) throw new tools.DomainError('Choose stock or requests to import.');
  if (!Array.isArray(rows) || !rows.length) throw new tools.DomainError('The file has no data rows.');
  if (rows.length > MAX_IMPORT_ROWS) blocked.push(`The file has ${rows.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.`);
  const list = kind === 'stock' ? state.stock : state.requests;
  const existing = new Map();
  for (const entry of list) existing.set(dupKey(kind, entry), entry);
  const inFile = new Map();
  const planned = [];
  rows.slice(0, MAX_IMPORT_ROWS + 1).forEach((raw, index) => {
    // The browser keeps blank spreadsheet lines out of the payload, so it also sends each row's own line number.
    const row = Number.isInteger(raw?._row) && raw._row >= 2 && raw._row < 100000 ? raw._row : index + 2;
    const result = { row, status: 'ok', errors: [], entry: null };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { result.status = 'error'; result.errors = ['This row could not be read.']; planned.push(result); return; }
    const parsed = rowEntry(kind, raw, state, now, tools);
    if (parsed.errors.length) { result.status = 'error'; result.errors = parsed.errors; planned.push(result); return; }
    result.entry = parsed.entry;
    const key = dupKey(kind, parsed.entry);
    if (inFile.has(key)) { result.status = 'duplicate'; result.duplicateOf = { row: inFile.get(key) }; }
    else if (existing.has(key)) {
      const match = existing.get(key);
      result.status = 'duplicate';
      result.duplicateOf = { id: match.id, archived: Boolean(match.archivedAt) };
    }
    if (!inFile.has(key)) inFile.set(key, row);
    planned.push(result);
  });
  const count = (status) => planned.filter((row) => row.status === status).length;
  const allowDuplicates = options?.allowDuplicates === true;
  const importable = count('ok') + (allowDuplicates ? count('duplicate') : 0);
  const active = list.filter((entry) => !entry.archivedAt).length;
  if (active + importable > MAX_ACTIVE_RECORDS) blocked.push(`This drive can hold ${MAX_ACTIVE_RECORDS} active ${kind === 'stock' ? 'stock entries' : 'requests'}; ${Math.max(0, MAX_ACTIVE_RECORDS - active)} more fit. Archive finished records or import fewer rows.`);
  if (list.length + importable > MAX_TOTAL_RECORDS) blocked.push(`This drive keeps at most ${MAX_TOTAL_RECORDS} records of each kind including archived ones.`);
  const print = fingerprint(kind, rows);
  const repeated = (state.imports ?? []).find((entry) => entry.fingerprint === print);
  if (repeated && options?.repeat !== true) blocked.push(`This exact file was already imported${repeated.fileName ? ` as “${repeated.fileName}”` : ''} on ${repeated.at.slice(0, 10)}. Importing it again would duplicate every row.`);
  return {
    kind, total: rows.length, rows: planned, ok: count('ok'), errors: count('error'), duplicates: count('duplicate'), importable,
    blocked, fingerprint: print, repeated: repeated ? { id: repeated.id, fileName: repeated.fileName, at: repeated.at } : null,
    room: { active, activeLimit: MAX_ACTIVE_RECORDS, total: list.length, totalLimit: MAX_TOTAL_RECORDS },
    estimatedBytes: importable * ROW_BYTES[kind],
  };
}

export function importCommand(next, command, now, tools) {
  const kind = command.kind;
  const plan = importPlan(next, kind, command.rows, { allowDuplicates: command.allowDuplicates === true, repeat: command.repeat === true }, now, tools);
  if (plan.blocked.length) throw new tools.DomainError(plan.blocked[0], 409);
  const bad = plan.rows.filter((row) => row.status === 'error');
  if (bad.length && command.skipInvalid !== true) {
    const shown = bad.slice(0, 3).map((row) => `Row ${row.row}: ${row.errors[0]}`).join(' ');
    throw new tools.DomainError(`${bad.length} ${bad.length === 1 ? 'row has' : 'rows have'} errors, so nothing was imported. ${shown}`, 400);
  }
  const accepted = plan.rows.filter((row) => row.status === 'ok' || (row.status === 'duplicate' && command.allowDuplicates === true));
  if (!accepted.length) throw new tools.DomainError('There are no valid rows to import.', 400);
  const fileName = command.fileName ? tools.cleanText(command.fileName, 'File name', 80) : 'pasted data';
  const stamp = String(command.id).replaceAll('-', '').slice(0, 10);
  const entries = accepted.map(({ row, entry }) => ({
    id: `imp-${stamp}-${row}`, ...entry, importId: command.id,
    ...(kind === 'requests' ? { verifiedAt: now, createdAt: now } : { createdAt: now, loggedQuantity: entry.quantity }),
  }));
  const ids = new Set([...next.stock, ...next.requests].map(e => e.id));
  for (const { id } of entries) {
    if (ids.has(id)) throw new tools.DomainError('Record ID already used. Refresh and retry.', 409);
    ids.add(id);
  }
  (kind === 'stock' ? next.stock : next.requests).unshift(...entries);
  const skipped = plan.rows.length - accepted.length;
  next.imports = [{
    id: command.id, kind, fileName, at: now, role: command.role ?? 'demo', rows: plan.total, added: entries.length,
    invalid: plan.errors, duplicates: plan.duplicates, skipped, fingerprint: plan.fingerprint,
    units: entries.reduce((sum, entry) => sum + entry.quantity, 0),
  }, ...(next.imports ?? [])].slice(0, MAX_IMPORTS);
  const bytes = new TextEncoder().encode(JSON.stringify(next)).length;
  if (bytes > STORAGE_LIMIT_BYTES) throw new tools.DomainError('This import would take the workspace past its storage limit, so nothing was imported. Import fewer rows or start another workspace.', 409);
  const units = next.imports[0].units;
  return `Imported ${entries.length} ${kind === 'stock' ? 'stock' : 'request'} ${entries.length === 1 ? 'row' : 'rows'} (${units} items) from ${fileName}${skipped ? `; skipped ${skipped}` : ''}.`;
}

// A record can be archived only when nothing live depends on it. Delivered receipts stay in the ledger either way.
export function archiveBlockers(state, kind, id, tools) {
  const own = (pickup) => kind === 'stock' ? pickup.stockId === id : pickup.requestId === id || pickup.revision?.fromRequestId === id;
  const reasons = [];
  const live = state.pickups.filter((pickup) => own(pickup) && LIVE_STATUSES.includes(pickup.status));
  if (live.length) reasons.push(`${live.length} live ${live.length === 1 ? 'pickup' : 'pickups'} (${[...new Set(live.map((p) => p.volunteer))].slice(0, 3).join(', ')}) still ${kind === 'stock' ? 'reserve or carry this stock' : 'deliver to this shelter'}`);
  const owed = state.pickups.filter((pickup) => own(pickup) && !LIVE_STATUSES.includes(pickup.status) && tools.unaccountedOf(pickup) > 0);
  if (owed.length) reasons.push(`${owed.reduce((sum, p) => sum + tools.unaccountedOf(p), 0)} items are unaccounted for and need returning or writing off`);
  const open = (state.incidents ?? []).filter((incident) => incident.status !== 'resolved' && state.pickups.some((p) => p.id === incident.pickupId && own(p)));
  if (open.length) reasons.push(`${open.length} open ${open.length === 1 ? 'incident' : 'incidents'} must be resolved`);
  if (kind === 'stock') {
    const pledges = (state.pledges ?? []).filter((pledge) => pledge.stockId === id && pledge.status === 'pending');
    if (pledges.length) reasons.push(`${pledges.length} pending ${pledges.length === 1 ? 'pledge' : 'pledges'} await inspection`);
  }
  return reasons;
}

// A resolved report has already written its outcome onto the pickup (returned, received, written off), so archiving it
// only hides the record from the working list and frees an active slot. Nothing in the ledger is recalculated.
function archiveIncident(next, command, now, tools) {
  const incident = tools.findRow(next.incidents ?? [], command.targetId, 'Incident report');
  const label = `${incident.kind} report on #${incident.pickupId.slice(0, 8)}`;
  if (command.type === 'archive-record') {
    if (incident.archivedAt) throw new tools.DomainError('This report is already archived.', 409);
    if (incident.status !== 'resolved') throw new tools.DomainError('Only resolved reports can be archived. Resolve this report first.', 409);
    incident.archivedAt = now;
    if (command.reason) incident.archiveReason = tools.cleanText(command.reason, 'Reason', 160);
    return `Archived the ${label}. Its resolution and history are kept.`;
  }
  if (!incident.archivedAt) throw new tools.DomainError('This report is not archived.', 409);
  if (next.incidents.filter((entry) => !entry.archivedAt).length >= MAX_ACTIVE_INCIDENTS) {
    throw new tools.DomainError(`This drive already has ${MAX_ACTIVE_INCIDENTS} active incident reports. Archive another first.`, 409);
  }
  delete incident.archivedAt;
  delete incident.archiveReason;
  return `Restored the ${label}.`;
}

export function archiveCommand(next, command, now, tools) {
  if (command.kind === 'incident') return archiveIncident(next, command, now, tools);
  const kind = command.kind === 'stock' ? 'stock' : command.kind === 'request' ? 'request' : null;
  if (!kind) throw new tools.DomainError('Choose a stock entry, a request or an incident report.');
  const entry = tools.findRow(kind === 'stock' ? next.stock : next.requests, command.targetId, 'The entry');
  if (command.type === 'archive-record') {
    if (entry.archivedAt) throw new tools.DomainError('This entry is already archived.', 409);
    const reasons = archiveBlockers(next, kind, entry.id, tools);
    if (reasons.length) throw new tools.DomainError(`${entry.name} cannot be archived yet: ${reasons.join('; ')}.`, 409);
    entry.archivedAt = now;
    if (command.reason) entry.archiveReason = tools.cleanText(command.reason, 'Reason', 160);
    return `Archived ${entry.name} (${entry.item.toLowerCase()}). Its delivery history is kept.`;
  }
  if (!entry.archivedAt) throw new tools.DomainError('This entry is not archived.', 409);
  const list = kind === 'stock' ? next.stock : next.requests;
  if (list.filter((row) => !row.archivedAt).length >= MAX_ACTIVE_RECORDS) throw new tools.DomainError(`This drive already has ${MAX_ACTIVE_RECORDS} active entries. Archive another first.`, 409);
  delete entry.archivedAt;
  delete entry.archiveReason;
  return `Restored ${entry.name} (${entry.item.toLowerCase()}).`;
}

export function catalogCommand(next, command, now, tools) {
  if (command.type === 'rename-workspace') {
    next.title = tools.cleanText(command.title, 'Drive name', 60);
    return `Renamed this drive to “${next.title}”.`;
  }
  next.catalog ??= { items: [], sizes: [] };
  const taken = (name, pool) => pool.some((value) => value.toLowerCase() === name.toLowerCase());
  const usedItem = (name) => [...next.stock, ...next.requests].some((entry) => entry.item === name);
  const usedSize = (name) => [...next.stock, ...next.requests].some((entry) => entry.size === name);
  switch (command.action) {
    case 'add-item': {
      const name = tools.cleanText(command.name, 'Category name', 30);
      if (/[=+@]/.test(name[0])) throw new tools.DomainError('Category names cannot start with = + or @.');
      if (taken(name, itemsOf(next))) throw new tools.DomainError('That category already exists.', 409);
      if (next.catalog.items.length >= MAX_CUSTOM_ITEMS) throw new tools.DomainError(`A drive can add up to ${MAX_CUSTOM_ITEMS} categories of its own.`, 409);
      next.catalog.items.push({ name, sized: command.sized === true });
      return `Added the category “${name}”${command.sized === true ? ' (needs a size)' : ''}.`;
    }
    case 'remove-item': {
      const found = next.catalog.items.find((entry) => entry.name === command.name);
      if (!found) throw new tools.DomainError('Only categories you added can be removed.', 404);
      if (usedItem(found.name)) throw new tools.DomainError(`“${found.name}” is used by stock or requests (archived ones count), so it cannot be removed.`, 409);
      next.catalog.items = next.catalog.items.filter((entry) => entry !== found);
      return `Removed the category “${found.name}”.`;
    }
    case 'add-size': {
      const name = tools.cleanText(command.name, 'Size', 20);
      if (taken(name, sizesOf(next))) throw new tools.DomainError('That size already exists.', 409);
      if (next.catalog.sizes.length >= MAX_CUSTOM_SIZES) throw new tools.DomainError(`A drive can add up to ${MAX_CUSTOM_SIZES} sizes of its own.`, 409);
      next.catalog.sizes.push(name);
      return `Added the size “${name}”.`;
    }
    case 'remove-size': {
      if (!next.catalog.sizes.includes(command.name)) throw new tools.DomainError('Only sizes you added can be removed.', 404);
      if (usedSize(command.name)) throw new tools.DomainError(`“${command.name}” is used by stock or requests, so it cannot be removed.`, 409);
      next.catalog.sizes = next.catalog.sizes.filter((name) => name !== command.name);
      return `Removed the size “${command.name}”.`;
    }
    default: throw new tools.DomainError('Choose what to change in the catalog.');
  }
}
export { ITEMS, SIZES };
