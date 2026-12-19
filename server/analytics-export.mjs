// CSV and PDF exports of an analytics report. Both are built from the same report object the dashboard renders,
// so an export can never disagree with the screen. The module is pure (no Node or browser APIs) and is shared by the
// browser download buttons and the server tests.
import { SCENARIOS } from './analytics.mjs';

const formatNumber = (value) => value === null || value === undefined ? 'n/a' : String(value);
const describeFilters = (filters) => [filters.item && `item: ${filters.item}`, filters.shelter && `shelter: ${filters.shelter}`,
  filters.locality && `locality: ${filters.locality}`].filter(Boolean).join('; ') || 'none';
export const dataLabel = (report) => report.synthetic
  ? 'Demo or synthetic sample data. These figures describe sample records, not field impact.'
  : 'Recorded drive data.';
export const scenarioLabel = (report) => report.filters.scenario === 'weather'
  ? 'Forecast weather (Open-Meteo night minimums)' : SCENARIOS[report.filters.scenario].label;

function cell(value) {
  const raw = String(value ?? '');
  // A leading = + - @ would run as a spreadsheet formula, so such cells are prefixed with an apostrophe.
  const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Spreadsheet-ready CSV (UTF-8; callers add a byte order mark for Excel). Observed and estimated sections are separate. */
export function analyticsCsv(report) {
  const rows = [
    ['WarmRoute drive analytics'],
    ['Drive', report.title ?? 'Untitled drive'],
    ['Generated (UTC)', report.generatedAt],
    ['Date range (IST)', `${report.range.from} to ${report.range.to}`, `${report.range.days} days`],
    ['Filters', describeFilters(report.filters)],
    ['Data', dataLabel(report)],
    [],
    ['OBSERVED RESULTS'],
    ['Metric', 'Value', 'Unit', 'Window', 'Calculation'],
    ...report.metrics.map((metric) => [metric.label, formatNumber(metric.value), metric.unit, metric.window, metric.calculation]),
    [],
    ['Daily totals'],
    ['Date (IST)', 'Items donated', 'Items delivered', 'Items requested', 'Pickups claimed', 'Expired or missed reservations'],
    ...report.daily.map((day) => [day.day, day.donated, day.delivered, day.requested, day.claims, day.expiries]),
    ['Total', ...['donated', 'delivered', 'requested', 'claims', 'expiries'].map((key) => report.daily.reduce((total, day) => total + day[key], 0))],
    [],
    ['Shelter fulfilment (requests created in the range, delivered so far)'],
    ['Shelter', 'Locality', 'Requests', 'Items requested', 'Items delivered', 'Fulfilment %'],
    ...report.shelters.map((row) => [row.name, row.area, row.requests, row.requested, row.delivered, formatNumber(row.fulfilment)]),
    [],
    ['Urgent and normal requests (requests created in the range)'],
    ['Priority', 'Requests', 'Items requested', 'Items delivered', 'Fulfilment %', 'On-time %', 'Median hours to first delivery'],
    ...report.priorities.map((row) => [row.priority, row.requests, row.requested, row.delivered, formatNumber(row.fulfilment), formatNumber(row.onTime), formatNumber(row.firstDeliveryHours)]),
    [],
    ['Volunteers (trips claimed in the range)'],
    ['Volunteer', 'Trips claimed', 'Trips completed', 'Items claimed', 'Capacity offered', 'Load factor %', 'On-time %'],
    ...report.volunteers.rows.map((row) => [row.name, row.trips, row.completed, row.items, row.capacity, formatNumber(row.loadFactor), formatNumber(row.onTime)]),
    [],
    ['Shortages now (uncovered need against stock in the same locality)'],
    ['Locality', 'Item', 'Uncovered need', 'Available locally', 'Shortage'],
    ...report.shortages.map((row) => [row.locality, row.item, row.need, row.available, row.shortage]),
    [],
    ['ESTIMATES (projections, not observed results)'],
    ['Stock run-out estimate', 'Available stock ÷ items delivered per day in the range'],
    ['Item', 'Available now', 'Uncovered need', 'Delivered per day', 'Status', 'Days left (estimate)', 'Run-out date (estimate)', 'Note'],
    ...report.runout.map((row) => [row.item, row.available, row.uncovered, row.perDay, row.status, formatNumber(row.daysLeft), row.date ?? '', row.note ?? '']),
    [],
    ['Seven-day demand forecast (estimate)', report.forecast.status === 'estimate' ? `Scenario: ${scenarioLabel(report)}` : 'Not enough history'],
    ['Method', report.forecast.method],
    ['History used', report.forecast.window, `${report.forecast.historyDays} days, demand on ${report.forecast.activeDays}`],
    ...(report.forecast.status === 'estimate' ? [
      ['Date (IST)', 'Scenario', 'Multiplier', 'Night minimum °C', 'Expected items', 'Low', 'High'],
      ...report.forecast.days.map((day) => [day.day, SCENARIOS[day.scenario].label + (day.assumed ? ' (no forecast; assumed)' : ''), day.multiplier,
        formatNumber(day.minimum), day.expected, day.low, day.high]),
      ['Seven-day total', '', '', '', report.forecast.total.expected, report.forecast.total.low, report.forecast.total.high],
    ] : [['Reason', report.forecast.reason]]),
    [],
    ['Notes'],
    ...report.notes.map((note) => [note]),
  ];
  return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------------------------------------------
// A minimal PDF 1.4 writer: Helvetica in WinAnsi encoding, filled rectangles and lines. Characters outside WinAnsi
// are replaced with "?" (the CSV keeps full UTF-8).
const WIN_ANSI = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140,
  'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
const REPLACE = { '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '−': '-', '\u202f': ' ' };

function pdfString(text) {
  let out = '';
  for (const char of String(text)) {
    const swap = REPLACE[char];
    if (swap) { out += pdfString(swap); continue; }
    const code = WIN_ANSI[char] ?? char.codePointAt(0);
    if (code === 40 || code === 41 || code === 92) out += '\\' + char;
    else if (code >= 32 && code <= 126) out += char;
    else if (code >= 128 && code <= 255) out += '\\' + code.toString(8).padStart(3, '0');
    else out += '?';
  }
  return out;
}

const WIDTH = 595;
const HEIGHT = 842;
const MARGIN = 42;
const ink = { text: [0.13, 0.11, 0.17], muted: [0.42, 0.39, 0.47], line: [0.88, 0.86, 0.9], purple: [0.4, 0.27, 0.67],
  series1: [0.145, 0.49, 0.878], series2: [0.957, 0.447, 0.188], estimate: [0.78, 0.76, 0.84], warn: [0.86, 0.24, 0.24] };
const color = ([r, g, b], op) => `${r} ${g} ${b} ${op}`;
// Width of a Helvetica string, approximated: good enough for wrapping and truncating table cells.
const measure = (text, size) => [...String(text)].reduce((total, char) => total + (/[il.,:;'|!]/.test(char) ? 0.28 : /[mwMW@]/.test(char) ? 0.85 : /[A-Z0-9]/.test(char) ? 0.64 : 0.52), 0) * size;

class Document {
  constructor(footer) {
    this.pages = [];
    this.footer = footer;
    this.newPage();
  }
  newPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = HEIGHT - MARGIN;
  }
  ensure(space) {
    if (this.y - space < MARGIN + 20) this.newPage();
  }
  text(x, y, value, { size = 9, bold = false, fill = ink.text } = {}) {
    this.ops.push(`BT ${color(fill, 'rg')} /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfString(value)}) Tj ET`);
  }
  rect(x, y, w, h, fill) {
    this.ops.push(`${color(fill, 'rg')} ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
  line(x1, y1, x2, y2, stroke = ink.line, width = 0.6, dash = '') {
    this.ops.push(`${color(stroke, 'RG')} ${width} w ${dash ? `[${dash}] 0 d` : '[] 0 d'} ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }
  paragraph(value, { size = 9, bold = false, fill = ink.text, indent = 0 } = {}) {
    const width = WIDTH - 2 * MARGIN - indent;
    const words = String(value).split(/\s+/);
    let line = '';
    const flush = () => {
      this.ensure(size + 4);
      this.text(MARGIN + indent, this.y - size, line, { size, bold, fill });
      this.y -= size + 4;
    };
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (measure(next, size) > width && line) { flush(); line = word; } else line = next;
    }
    if (line) flush();
  }
  heading(value, note) {
    this.ensure(60);
    this.y -= 10;
    this.text(MARGIN, this.y - 13, value, { size: 13, bold: true, fill: ink.purple });
    this.y -= 19;
    if (note) this.paragraph(note, { size: 8, fill: ink.muted });
    this.y -= 2;
  }
  table(columns, rows) {
    const total = WIDTH - 2 * MARGIN;
    const widths = columns.map((column) => column.width * total);
    const fit = (value, width, size) => {
      let textValue = String(value ?? '');
      while (textValue.length > 1 && measure(textValue, size) > width - 6) textValue = textValue.slice(0, -2) + '…';
      return textValue;
    };
    const draw = (values, bold) => {
      this.ensure(15);
      let x = MARGIN;
      values.forEach((value, index) => {
        const size = 8;
        const shown = fit(value, widths[index], size);
        const right = columns[index].align === 'right';
        this.text(right ? x + widths[index] - 3 - measure(shown, size) : x + 3, this.y - 10, shown, { size, bold });
        x += widths[index];
      });
      this.y -= 14;
      this.line(MARGIN, this.y + 1, WIDTH - MARGIN, this.y + 1);
    };
    draw(columns.map((column) => column.label), true);
    if (!rows.length) {
      this.paragraph('No records in this selection.', { size: 8, fill: ink.muted });
      return;
    }
    for (const row of rows) draw(row, false);
  }
  // Vertical bars per day, up to two series side by side, with a light estimate band where requested.
  bars({ labels, series, height = 120, estimate = null }) {
    this.ensure(height + 46);
    const top = this.y - 6;
    const bottom = top - height;
    const left = MARGIN + 30;
    const right = WIDTH - MARGIN;
    const max = Math.max(1, ...series.flatMap((entry) => entry.values), ...(estimate ? estimate.high : []));
    const step = (right - left) / labels.length;
    const barWidth = Math.max(1.5, Math.min(14, (step - 3) / series.length - 1));
    this.line(left, bottom, right, bottom, ink.muted, 0.8);
    this.line(left, top, right, top, ink.line, 0.4, '2 2');
    this.text(MARGIN, top - 3, String(Math.round(max)), { size: 7, fill: ink.muted });
    this.text(MARGIN, bottom - 2, '0', { size: 7, fill: ink.muted });
    labels.forEach((label, index) => {
      const x = left + index * step + (step - (barWidth + 1) * series.length) / 2;
      series.forEach((entry, s) => {
        const value = entry.values[index];
        if (value > 0) this.rect(x + s * (barWidth + 1), bottom, barWidth, (value / max) * height, entry.fill);
      });
      if (estimate) {
        const cx = x + barWidth / 2;
        this.line(cx, bottom + (estimate.low[index] / max) * height, cx, bottom + (estimate.high[index] / max) * height, ink.text, 0.8);
      }
      const every = Math.ceil(labels.length / 10);
      if (index % every === 0) this.text(left + index * step, bottom - 10, label.slice(5), { size: 6.5, fill: ink.muted });
    });
    let lx = left;
    for (const entry of series) {
      this.rect(lx, bottom - 24, 7, 7, entry.fill);
      this.text(lx + 10, bottom - 23, entry.name, { size: 7.5, fill: ink.text });
      lx += 18 + measure(entry.name, 7.5) + 12;
    }
    if (estimate) this.text(lx, bottom - 23, '| line = low-high range', { size: 7.5, fill: ink.text });
    this.y = bottom - 34;
  }
  bytes() {
    const objects = [];
    const add = (body) => { objects.push(body); return objects.length; };
    const catalog = add(null);
    const pagesId = add(null);
    const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = this.pages.map((ops, index) => {
      const footer = [`BT ${color(ink.muted, 'rg')} /F1 7.5 Tf 1 0 0 1 ${MARGIN} 24 Tm (${pdfString(`${this.footer} · page ${index + 1} of ${this.pages.length}`)}) Tj ET`];
      const stream = [...ops, ...footer].join('\n');
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`);
    });
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = objects.map((body, index) => {
      const at = out.length;
      out += `${index + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => String(at).padStart(10, '0') + ' 00000 n \n').join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // Every character above is 7-bit ASCII (pdfString escapes the rest), so one byte per character.
    return Uint8Array.from(out, (char) => char.charCodeAt(0));
  }
}

/** A printable A4 report. Observed figures come first; estimates follow under their own heading. */
export function analyticsPdf(report) {
  const doc = new Document(`WarmRoute analytics · ${report.range.from} to ${report.range.to} IST${report.synthetic ? ' · SAMPLE DATA, NOT FIELD IMPACT' : ''}`);
  doc.text(MARGIN, doc.y - 20, 'WarmRoute drive analytics', { size: 20, bold: true, fill: ink.purple });
  doc.y -= 30;
  doc.paragraph(`${report.title ?? 'Untitled drive'} · ${report.range.from} to ${report.range.to} (IST, ${report.range.days} days) · filters: ${describeFilters(report.filters)}`, { size: 9, fill: ink.muted });
  doc.paragraph(`Generated ${report.generatedAt} (UTC)`, { size: 8, fill: ink.muted });
  doc.y -= 4;
  doc.paragraph(dataLabel(report), { size: 9, bold: true, fill: report.synthetic ? ink.warn : ink.text });

  doc.heading('Observed results', 'Counted from dated drive records. Each figure states its window and calculation.');
  doc.table([{ label: 'Metric', width: 0.34 }, { label: 'Value', width: 0.18, align: 'right' }, { label: 'Window', width: 0.48 }],
    report.metrics.map((metric) => [metric.label, metric.value === null ? 'n/a' : `${metric.value}${metric.unit === '%' ? '%' : ' ' + metric.unit}`, metric.window]));
  doc.y -= 6;
  doc.paragraph('How each figure is calculated', { size: 9, bold: true });
  for (const metric of report.metrics) doc.paragraph(`${metric.label}: ${metric.calculation}`, { size: 7.5, fill: ink.muted, indent: 8 });

  doc.heading('Daily donations and deliveries', `Items per day, ${report.range.from} to ${report.range.to} (IST).`);
  doc.bars({ labels: report.daily.map((day) => day.day), series: [
    { name: 'Items donated', fill: ink.series1, values: report.daily.map((day) => day.donated) },
    { name: 'Items delivered', fill: ink.series2, values: report.daily.map((day) => day.delivered) }] });
  doc.table([{ label: 'Date', width: 0.2 }, { label: 'Donated', width: 0.16, align: 'right' }, { label: 'Delivered', width: 0.16, align: 'right' },
    { label: 'Requested', width: 0.16, align: 'right' }, { label: 'Claims', width: 0.14, align: 'right' }, { label: 'Expired/missed', width: 0.18, align: 'right' }],
  [...report.daily.map((day) => [day.day, day.donated, day.delivered, day.requested, day.claims, day.expiries]),
    ['Total', report.totals.donated, report.totals.delivered, report.totals.requested, report.totals.claims, report.totals.expired + report.totals.missed]]);

  doc.heading('Urgent and normal requests', 'Requests created in the range; delivered so far.');
  doc.table([{ label: 'Priority', width: 0.16 }, { label: 'Requests', width: 0.12, align: 'right' }, { label: 'Requested', width: 0.13, align: 'right' },
    { label: 'Delivered', width: 0.13, align: 'right' }, { label: 'Fulfilled', width: 0.13, align: 'right' }, { label: 'On time', width: 0.13, align: 'right' }, { label: 'Hours to first delivery', width: 0.2, align: 'right' }],
  report.priorities.map((row) => [row.priority, row.requests, row.requested, row.delivered, pct(row.fulfilment), pct(row.onTime), formatNumber(row.firstDeliveryHours)]));

  doc.heading('Shelter fulfilment', 'Requests created in the range; lowest fulfilment first.');
  doc.table([{ label: 'Shelter', width: 0.34 }, { label: 'Locality', width: 0.2 }, { label: 'Requested', width: 0.15, align: 'right' }, { label: 'Delivered', width: 0.15, align: 'right' }, { label: 'Fulfilled', width: 0.16, align: 'right' }],
    report.shelters.map((row) => [row.name, row.area, row.requested, row.delivered, pct(row.fulfilment)]));

  doc.heading('Volunteers', 'Trips claimed in the range. Load factor = items claimed ÷ carrying capacity offered.');
  doc.table([{ label: 'Volunteer', width: 0.28 }, { label: 'Trips', width: 0.12, align: 'right' }, { label: 'Completed', width: 0.14, align: 'right' }, { label: 'Items', width: 0.12, align: 'right' },
    { label: 'Load factor', width: 0.17, align: 'right' }, { label: 'On time', width: 0.17, align: 'right' }],
  report.volunteers.rows.map((row) => [row.name, row.trips, row.completed, row.items, pct(row.loadFactor), pct(row.onTime)]));

  doc.heading('Shortages now', 'Uncovered need against inspected stock available in the same locality.');
  doc.table([{ label: 'Locality', width: 0.28 }, { label: 'Item', width: 0.22 }, { label: 'Uncovered need', width: 0.17, align: 'right' }, { label: 'Available', width: 0.16, align: 'right' }, { label: 'Shortage', width: 0.17, align: 'right' }],
    report.shortages.map((row) => [row.locality, row.item, row.need, row.available, row.shortage]));

  doc.newPage();
  doc.text(MARGIN, doc.y - 18, 'ESTIMATES', { size: 16, bold: true, fill: ink.warn });
  doc.y -= 26;
  doc.paragraph('Everything on this page is a projection from past records under stated assumptions. It is not an observed result.', { size: 9, fill: ink.muted });
  doc.heading('Stock run-out', 'Available stock ÷ items delivered per day in the selected range.');
  doc.table([{ label: 'Item', width: 0.18 }, { label: 'Available', width: 0.12, align: 'right' }, { label: 'Uncovered', width: 0.12, align: 'right' }, { label: 'Per day', width: 0.11, align: 'right' },
    { label: 'Estimate', width: 0.47 }],
  report.runout.map((row) => [row.item, row.available, row.uncovered, row.perDay, row.status === 'estimate' ? `About ${row.daysLeft} days, around ${row.date}` : row.note]));
  const forecast = report.forecast;
  doc.heading('Seven-day demand forecast', forecast.method);
  if (forecast.status !== 'estimate') doc.paragraph(`Not enough history. ${forecast.reason}`, { size: 9, bold: true });
  else {
    doc.paragraph(`Scenario: ${scenarioLabel(report)}. Baseline ${forecast.baseline} items a day (± ${forecast.spread}) from ${forecast.window}. Seven-day total: about ${forecast.total.expected} items (range ${forecast.total.low}–${forecast.total.high}).`, { size: 9 });
    doc.bars({ labels: forecast.days.map((day) => day.day), series: [{ name: 'Expected items (estimate)', fill: ink.estimate, values: forecast.days.map((day) => day.expected) }],
      estimate: { low: forecast.days.map((day) => day.low), high: forecast.days.map((day) => day.high) }, height: 100 });
    doc.table([{ label: 'Date', width: 0.18 }, { label: 'Scenario', width: 0.3 }, { label: 'Night min', width: 0.13, align: 'right' }, { label: 'Expected', width: 0.13, align: 'right' }, { label: 'Low', width: 0.13, align: 'right' }, { label: 'High', width: 0.13, align: 'right' }],
      forecast.days.map((day) => [day.day, SCENARIOS[day.scenario].label + (day.assumed ? ' (assumed)' : ''), day.minimum === undefined ? '' : `${day.minimum} °C`, day.expected, day.low, day.high]));
    doc.paragraph(`Scenario multipliers are planning assumptions: ${Object.values(SCENARIOS).map((entry) => `${entry.label} ×${entry.multiplier} (${entry.rule})`).join('; ')}.`, { size: 7.5, fill: ink.muted });
  }
  doc.heading('Notes');
  for (const note of report.notes) doc.paragraph('• ' + note, { size: 8, fill: ink.muted });
  return doc.bytes();
}
const pct = (value) => value === null || value === undefined ? 'n/a' : `${value}%`;
