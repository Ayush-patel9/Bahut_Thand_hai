// Reading and writing the spreadsheets used for bulk imports. Only the browser parts touch the file libraries, and they
// are loaded on demand so the main bundle stays small.
import { COLUMNS, mapHeaders } from '../server/records.mjs';

export const SAMPLES = {
  stock: [
    ['Community Hall', 'Lajpat Nagar', 'Blankets', '', '40', 'yes', '28.57', '77.24'],
    ['Gurudwara Langar Hall', 'Karol Bagh', 'Jackets', 'Adult M', '25', 'yes', '28.65', '77.19'],
    ['School Gym', 'Dwarka', 'Sweaters', '', '30', 'no', '', ''],
    ['Rotary Club Store', 'Saket', 'Winter kits', '', '12', 'yes', '', ''],
  ],
  requests: [
    ['Yamuna Night Shelter', 'Kashmere Gate', 'Blankets', '', '60', 'Urgent', 'TOMORROW 18:00', '28.67', '77.23'],
    ['Umeed Transit Home', 'Lajpat Nagar', 'Jackets', 'Adult M', '35', 'High', 'TOMORROW 20:00', '', ''],
    ['Rain Basera', 'Sarai Kale Khan', 'Sweaters', '', '20', 'Normal', '', '', ''],
  ],
};

// Sample deadlines are always tomorrow, so the sample data previews cleanly on any day.
function sampleTable(kind, now = new Date()) {
  const day = new Date(now.getTime() + 5.5 * 3600000 + 86400000).toISOString().slice(0, 10);
  return SAMPLES[kind].map((row) => row.map((cell) => String(cell).replace('TOMORROW', day)));
}

export const headerRow = (kind) => COLUMNS[kind].map((column) => column.label);
export const exampleRows = (kind) => [COLUMNS[kind].map((column) => column.example)];

// RFC 4180 style: quoted fields, doubled quotes, commas, tabs or semicolons as separators, CRLF or LF.
export function parseCsv(input) {
  const text = String(input).replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = [',', '\t', ';'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('A quoted value in the file never ends. Check for a stray quotation mark.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const quote = (value) => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
// Cells that a spreadsheet would treat as formulas are prefixed so an exported file cannot run code.
const safe = (value) => /^[=+@]|^-(?![\d.])/.test(value) ? `'${value}` : value;
export const toCsv = (table) => table.map((row) => row.map((cell) => quote(safe(String(cell ?? '')))).join(',')).join('\r\n') + '\r\n';

export function templateTable(kind, { sample = false, now } = {}) {
  return [headerRow(kind), ...(sample ? sampleTable(kind, now) : exampleRows(kind))];
}

const pad = (n) => String(n).padStart(2, '0');
const cellText = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // Spreadsheet dates carry the wall-clock time the author typed, in UTC fields.
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`;
  }
  return String(value).trim();
};

// Turn a header-plus-lines table into row objects keyed by canonical column. Blank lines are skipped but rows keep the line number shown in the spreadsheet.
export function tableToRows(kind, table) {
  const lines = table.map((line) => line.map(cellText));
  const start = lines.findIndex((line) => line.some(Boolean));
  if (start < 0) return { rows: [], missing: [], ignored: [], error: 'The file is empty.' };
  const { columns, missing, ignored } = mapHeaders(kind, lines[start]);
  if (missing.length) return { rows: [], missing, ignored, error: `The first row is missing these columns: ${missing.join(', ')}.` };
  const rows = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (!lines[i].some(Boolean)) continue;
    const row = { _row: i + 1 };
    for (const column of columns) row[column.key] = lines[i][column.index] ?? '';
    rows.push(row);
  }
  return { rows, missing, ignored, error: rows.length ? null : 'The file has a header row but no data rows.' };
}

export async function readFileTable(file) {
  if (file.size > 2_000_000) throw new Error('This file is larger than 2 MB. Split it into smaller files.');
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    return readSheet(file);
  }
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported. Save the sheet as .xlsx or .csv.');
  return parseCsv(await file.text());
}

export function download(name, blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export const downloadCsv = (kind, sample) => download(`warmroute-${kind}-${sample ? 'sample' : 'template'}.csv`,
  new Blob([toCsv(templateTable(kind, { sample }))], { type: 'text/csv;charset=utf-8' }));

export async function downloadXlsx(kind, sample) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const [header, ...rows] = templateTable(kind, { sample });
  const data = [header.map((value) => ({ value, fontWeight: 'bold' })), ...rows.map((row) => row.map((value) => ({ value })))];
  const blob = await writeExcelFile(data, { columns: header.map(() => ({ width: 24 })) }).toBlob();
  download(`warmroute-${kind}-${sample ? 'sample' : 'template'}.xlsx`, blob);
}
