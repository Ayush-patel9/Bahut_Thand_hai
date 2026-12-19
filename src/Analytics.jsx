import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ErrorBar, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarRange, ChartColumn, CloudSnow, Download, FileText, FlaskConical, Info, RotateCcw, TriangleAlert, Users } from 'lucide-react';
import { SCENARIOS, addDays } from '../server/analytics.mjs';
import { analyticsCsv, analyticsPdf, dataLabel } from '../server/analytics-export.mjs';
import { Button, Empty, ErrorMessage, Pill, Select } from './ui.jsx';
import { dateTime, formatNumber, msg, t, tm, tn } from './i18n.mjs';

// Categorical slots 1 and 2 of the validated reference palette (blue, orange) and a muted estimate fill.
const SERIES = { first: '#257de0', second: '#f47230', estimate: '#b9b0cc', estimateInk: '#6d5f86' };
const PRESETS = [7, 14, 30, 90];
// Bars grow into place unless the reader asked the system for reduced motion.
const animate = typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const number = { format: (value) => formatNumber(value) };
const shortDay = { format: (date) => dateTime(date, { day: 'numeric', month: 'short', timeZone: 'UTC' }) };
const longDay = { format: (date) => dateTime(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) };
const asDate = (day) => new Date(day + 'T00:00:00Z');
const formatDay = (day) => shortDay.format(asDate(day));
const show = (value, unit) => value === null || value === undefined ? t('n/a') : unit === '%' ? `${formatNumber(value)}%` : unit === 'min' ? t('{count} min', { count: value }) : number.format(value);

function download(name, parts, type) {
  const address = URL.createObjectURL(new Blob(parts, { type }));
  const anchor = document.createElement('a');
  anchor.href = address;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(address), 1_000);
}

async function fetchReport(id, filters, signal) {
  const key = sessionStorage.getItem('access-' + id);
  const response = await fetch(`/api/workspaces/${encodeURIComponent(id)}/analytics`, {
    method: 'POST', signal, body: JSON.stringify(filters),
    headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.analytics) {
    const error = new Error(data.error || msg('Analytics could not load. Check your connection and try again.'));
    error.status = response.status;
    throw error;
  }
  return data.analytics;
}

// Where the drive is: the average of its public area points, or central Delhi.
function driveCentre(workspace) {
  const points = [...workspace.requests, ...workspace.stock].map((entry) => entry.mapPoint).filter(Boolean);
  if (!points.length) return { lat: 28.61, lon: 77.21, label: msg('Delhi NCR (default)') };
  const mean = (index) => points.reduce((total, point) => total + point[index], 0) / points.length;
  return { lat: Number(mean(0).toFixed(2)), lon: Number(mean(1).toFixed(2)), label: msg('the drive’s area') };
}

export default function Analytics({ workspace, id, create, busy }) {
  const today = useMemo(() => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), []);
  const [preset, setPreset] = useState(14);
  const [filters, setFilters] = useState({ from: addDays(today, -13), to: today, item: '', shelter: '', locality: '', scenario: 'typical', weather: [] });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);
  const [weatherState, setWeatherState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const version = workspace.version;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchReport(id, filters, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]))
      .then((next) => {
        if (controller.signal.aborted) return;
        setReport(next);
        setError(null);
        setStale(false);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(failure);
        if ([401, 403, 404].includes(failure.status)) setReport(null);
        setStale(true);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, filters, version, attempt]);

  const change = (patch) => setFilters((current) => ({ ...current, ...patch }));
  const choosePreset = (days) => {
    setPreset(days);
    change({ from: addDays(today, -(days - 1)), to: today });
  };

  async function loadWeather() {
    const centre = driveCentre(workspace);
    setWeatherState({ loading: true });
    try {
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${centre.lat}&longitude=${centre.lon}&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=8`,
        { signal: AbortSignal.timeout(8_000) });
      const { daily } = await response.json();
      const weather = daily.time.map((day, index) => ({ day, minimum: daily.temperature_2m_min[index] }))
        .filter((entry) => entry.day > today && Number.isFinite(entry.minimum)).slice(0, 7);
      if (!weather.length) throw new Error('empty');
      setWeatherState({ at: new Date().toISOString(), place: centre.label });
      change({ scenario: 'weather', weather });
    } catch {
      setWeatherState({ error: msg('The weather forecast is unavailable. Choose a fixed scenario instead.') });
    }
  }

  const exportName = (extension) => `warmroute-analytics-${report.range.from}-to-${report.range.to}.${extension}`;
  const exportCsv = () => download(exportName('csv'), ['\uFEFF', analyticsCsv(report)], 'text/csv;charset=utf-8');
  const exportPdf = () => download(exportName('pdf'), [analyticsPdf(report)], 'application/pdf');

  if (!report) {
    return <section className="panel loading-state" aria-live="polite">
      <h1>{t("Analytics")}</h1>
      {error ? <><ErrorMessage message={tm(error.message)} /><Button onClick={() => setAttempt((n) => n + 1)}>{t("Try again")}</Button></> : <p>{t("Loading drive analytics…")}</p>}
    </section>;
  }
  const metric = Object.fromEntries(report.metrics.map((entry) => [entry.id, entry]));
  const isSample = /synthetic/i.test(report.title ?? '');
  const exportDisabled = loading || Boolean(error);

  return (
    <div className={`analytics ${loading ? 'analytics-loading' : ''}`} aria-busy={loading}>
      <div className="view-heading">
        <div><h1>{t("Analytics")}</h1><p>{t("Observed results from this drive’s records. Estimates are kept separate and labelled.")}</p></div>
        <div className="record-actions">
          <Button icon={Download} onClick={exportCsv} disabled={exportDisabled}>{t("Export CSV")}</Button>
          <Button icon={FileText} onClick={exportPdf} disabled={exportDisabled}>{t("Export PDF")}</Button>
        </div>
      </div>

      {report.synthetic && <div className="analytics-banner" role="note">
        <FlaskConical size={18} aria-hidden="true" />
        <p><strong>{isSample ? t('Synthetic sample history.') : t('Demo data.')}</strong> {tm(dataLabel(report).replace(/^Demo or synthetic sample data\. /, ''))}</p>
        {!isSample && create && <Button disabled={busy} onClick={() => create('history')}>{t("Open a 4-week sample")}</Button>}
      </div>}

      <section className="analytics-filters" aria-label={t("Analytics filters")}>
        <div className="segmented" role="group" aria-label={t("Date range")}>
          {PRESETS.map((days) => <button key={days} type="button" aria-pressed={preset === days} className={preset === days ? 'segment-on' : undefined}
            onClick={() => choosePreset(days)}>{t("{days} days",{days})}</button>)}
        </div>
        <label className="analytics-date"><span>{t("From")}</span>
          <input type="date" value={filters.from} max={filters.to} onChange={(event) => { if (event.target.value) { setPreset(null); change({ from: event.target.value }); } }} /></label>
        <label className="analytics-date"><span>{t("To")}</span>
          <input type="date" value={filters.to} min={filters.from} max={today} onChange={(event) => { if (event.target.value) { setPreset(null); change({ to: event.target.value }); } }} /></label>
        <Select aria-label={t("Filter by item")} value={filters.item} onChange={(event) => change({ item: event.target.value })}>
          <option value="">{t("All items")}</option>{report.options.items.map((item) => <option key={item} value={item}>{t(item)}</option>)}
        </Select>
        <Select aria-label={t("Filter by shelter")} value={filters.shelter} onChange={(event) => change({ shelter: event.target.value })}>
          <option value="">{t("All shelters")}</option>{report.options.shelters.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
        <Select aria-label={t("Filter by locality")} value={filters.locality} onChange={(event) => change({ locality: event.target.value })}>
          <option value="">{t("All localities")}</option>{report.options.localities.map((name) => <option key={name}>{name}</option>)}
        </Select>
        {(filters.item || filters.shelter || filters.locality || preset !== 14) && <Button icon={RotateCcw} onClick={() => {
          setPreset(14);
          change({ from: addDays(today, -13), to: today, item: '', shelter: '', locality: '' });
        }}>{t("Reset")}</Button>}
      </section>
      <p className="analytics-window" role="status"><CalendarRange size={15} aria-hidden="true" />
        {tn(report.range.days, 'Observed window: {from} to {to} (IST, {count} day)', 'Observed window: {from} to {to} (IST, {count} days)', { from: longDay.format(asDate(report.range.from)), to: longDay.format(asDate(report.range.to)) })}
        {loading && ' · ' + t('updating…')}</p>
      {error && <div className="analytics-error"><ErrorMessage message={stale ? `${tm(error.message)} ${t('Showing the report generated {time}.', { time: dateTime(report.generatedAt) })}` : tm(error.message)} />
        <Button onClick={() => setAttempt((n) => n + 1)}>{t("Retry")}</Button></div>}

      <section className="stats analytics-stats" aria-label={t("Observed results")}>
        {['delivered', 'donated', 'fulfilment', 'onTime', 'pickupTime', 'deliveryTime', 'expiries', 'utilisation'].map((key) => <Metric key={key} metric={metric[key]} />)}
      </section>

      <ChartPanel title={t("Daily donations and deliveries")} id="daily" icon={ChartColumn}
        summary={dailySummary(report)}
        table={<DataTable caption={t("Items per day")} columns={[msg('Date'), msg('Donated'), msg('Delivered'), msg('Requested'), msg('Claims'), msg('Expired or missed')]}
          rows={report.daily.map((day) => [formatDay(day.day), day.donated, day.delivered, day.requested, day.claims, day.expiries])}
          total={[t('Total'), report.totals.donated, report.totals.delivered, report.totals.requested, report.totals.claims, report.totals.expired + report.totals.missed]} />}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart accessibilityLayer={false} data={report.daily} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="#efecf3" />
            <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} minTickGap={12} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={44} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f3eff9' }} />
            <Legend content={<ChartLegend items={[[t('Items donated'), SERIES.first], [t('Items delivered'), SERIES.second]]} />} />
            <Bar isAnimationActive={animate} dataKey="donated" name={t("Items donated")} fill={SERIES.first} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar isAnimationActive={animate} dataKey="delivered" name={t("Items delivered")} fill={SERIES.second} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </ChartPanel>

      <div className="analytics-grid">
        <ChartPanel title={t("Urgent and normal requests")} id="priorities" icon={TriangleAlert}
          note={t("Requests created in the window; delivered so far.")}
          summary={prioritySummary(report)}
          table={<DataTable caption={t("Requests by priority")} columns={[msg('Priority'), msg('Requests'), msg('Requested'), msg('Delivered'), msg('Fulfilled'), msg('On time'), msg('Hours to first delivery')]}
            rows={report.priorities.map((row) => [t(row.priority), row.requests, row.requested, row.delivered, show(row.fulfilment, '%'), show(row.onTime, '%'), show(row.firstDeliveryHours)])} />}>
          {report.priorities.some((row) => row.requests) ? <ResponsiveContainer width="100%" height={230}>
            <BarChart accessibilityLayer={false} data={report.priorities} margin={{ top: 18, right: 8, bottom: 0, left: -12 }} barGap={2}>
              <CartesianGrid vertical={false} stroke="#efecf3" />
              <XAxis dataKey="priority" tickFormatter={(value) => t(value)} tick={{ fontSize: 12, fill: '#4d3b60' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} />
              <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={48} />
              <Tooltip content={<ChartTooltip unit="%" />} cursor={{ fill: '#f3eff9' }} />
              <Legend content={<ChartLegend items={[[t('Fulfilled'), SERIES.first], [t('On time'), SERIES.second]]} />} />
              <Bar isAnimationActive={animate} dataKey="fulfilment" name={t("Fulfilled")} fill={SERIES.first} radius={[4, 4, 0, 0]} maxBarSize={34}>
                <LabelList dataKey="fulfilment" position="top" formatter={(value) => `${formatNumber(value)}%`} style={{ fontSize: 11, fill: '#201b2b' }} />
              </Bar>
              <Bar isAnimationActive={animate} dataKey="onTime" name={t("On time")} fill={SERIES.second} radius={[4, 4, 0, 0]} maxBarSize={34}>
                <LabelList dataKey="onTime" position="top" formatter={(value) => `${formatNumber(value)}%`} style={{ fontSize: 11, fill: '#201b2b' }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer> : <Empty title={t("No requests in this window")} description={t("Widen the date range or clear a filter.")} />}
        </ChartPanel>

        <section className="panel analytics-panel" aria-labelledby="shortage-title">
          <div className="section-head"><div><h2 id="shortage-title"><CloudSnow size={18} aria-hidden="true" />{t("Shortages now")}</h2>
            <p>{t('Uncovered need against inspected stock in the same locality, as of {time}.', { time: dateTime(report.generatedAt, { hour: '2-digit', minute: '2-digit' }) })}</p></div></div>
          <DataTable caption={t("Shortages by locality and item")} columns={[msg('Locality'), msg('Item'), msg('Need'), msg('In locality'), msg('Short')]}
            rows={report.shortages.slice(0, 8).map((row) => [row.locality, t(row.item), row.need, row.available, row.shortage ? <strong key="s" className="short">{row.shortage}</strong> : '0'])}
            empty={t("Every open request is covered.")} />
        </section>
      </div>

      <div className="analytics-grid">
        <section className="panel analytics-panel" aria-labelledby="shelter-title">
          <div className="section-head"><div><h2 id="shelter-title">{t("Shelter fulfilment")}</h2><p>{t("Requests created in the window, lowest fulfilment first.")}</p></div></div>
          <DataTable caption={t("Fulfilment by shelter")} columns={[msg('Shelter'), msg('Requested'), msg('Delivered'), msg('Fulfilled')]}
            rows={report.shelters.map((row) => [<span key="n">{row.name}<small>{row.area}</small></span>, row.requested, row.delivered, <Meter key="m" value={row.fulfilment} />])}
            empty={t("No shelter requests were created in this window.")} />
        </section>
        <section className="panel analytics-panel" aria-labelledby="volunteer-title">
          <div className="section-head"><div><h2 id="volunteer-title"><Users size={18} aria-hidden="true" />{t("Volunteers")}</h2>
            <p>{t("Trips claimed in the window. Load factor = items claimed ÷ carrying capacity offered.")}</p></div></div>
          <DataTable caption={t("Volunteer utilisation")} columns={[msg('Volunteer'), msg('Trips'), msg('Done'), msg('Items'), msg('Load factor'), msg('On time')]}
            rows={report.volunteers.rows.map((row) => [row.name, row.trips, row.completed, row.items, <Meter key="m" value={row.loadFactor} />, show(row.onTime, '%')])}
            empty={t("No trips were claimed in this window.")} />
          {report.volunteers.idle.length > 0 && <p className="analytics-note">{t("Available but without a trip: {join}.",{join:report.volunteers.idle.join(', ')})}</p>}
        </section>
      </div>

      <Estimates report={report} filters={filters} change={change} loadWeather={loadWeather} weatherState={weatherState} />

      <section className="panel analytics-panel analytics-notes" aria-labelledby="notes-title">
        <div className="section-head"><div><h2 id="notes-title"><Info size={18} aria-hidden="true" />{t("About these figures")}</h2></div></div>
        <ul>{report.notes.map((note) => <li key={note}>{tm(note)}</li>)}
          <li>{t("Times are India Standard Time. Each figure’s calculation is under “How is this calculated?”.")}</li></ul>
      </section>
    </div>
  );
}

function Metric({ metric }) {
  return (
    <article className="stat-card analytics-metric">
      <div className="stat-top"><span>{t(metric.label)}</span></div>
      <strong>{show(metric.value, metric.unit)}</strong>
      <p>{CAPTIONS[metric.id] ? t(CAPTIONS[metric.id]) : t(metric.unit)}</p>
      <details><summary>{t("How is this calculated?")}</summary><p>{tm(metric.calculation)}</p><p>{t('Window: {window}.', { window: tm(metric.window) })}</p></details>
    </article>
  );
}

const CAPTIONS = { delivered: msg('accepted by shelters'), donated: msg('logged or pledged'), fulfilment: msg('of items requested in the window'),
  onTime: msg('of items with a deadline'), pickupTime: msg('median, claim to collection'), deliveryTime: msg('median, collection to receipt'),
  expiries: msg('expired or missed pickups'), utilisation: msg('of carrying capacity used') };

// Legend in series order (Recharts sorts by name). Swatches mirror the bars.
function ChartLegend({ items }) {
  return <ul className="chart-legend">{items.map(([name, fill]) => <li key={name}><i style={{ background: fill }} aria-hidden="true" />{name}</li>)}</ul>;
}

function Meter({ value }) {
  if (value === null || value === undefined) return <span className="muted">{t('n/a')}</span>;
  return <span className="meter"><span className="meter-track" aria-hidden="true"><i style={{ width: `${Math.min(100, value)}%` }} /></span>{formatNumber(value)}%</span>;
}

function ChartTooltip({ active, payload, label, unit = '' }) {
  if (!active || !payload?.length) return null;
  const heading = /^\d{4}-\d{2}-\d{2}$/.test(label) ? longDay.format(asDate(label)) : label;
  return (
    <div className="chart-tooltip">
      <p>{heading}</p>
      {payload.map((entry) => <p key={entry.dataKey}><i style={{ background: entry.color }} aria-hidden="true" /><strong>{number.format(entry.value)}{unit}</strong> {entry.name}</p>)}
    </div>
  );
}

function ChartPanel({ title, id, icon: Icon, note, summary, table, children }) {
  const [tableView, setTableView] = useState(false);
  return (
    <section className="panel analytics-panel" aria-labelledby={id + '-title'}>
      <div className="section-head">
        <div><h2 id={id + '-title'}>{Icon && <Icon size={18} aria-hidden="true" />}{title}</h2>{note && <p>{note}</p>}</div>
        <Button aria-expanded={tableView} aria-controls={id + '-view'} onClick={() => setTableView(!tableView)}>{tableView ? t('Show chart') : t('Show table')}</Button>
      </div>
      <figure className="chart-figure" id={id + '-view'}>
        {tableView ? table : <div className="chart-frame" aria-hidden="true">{children}</div>}
        <figcaption>{summary}</figcaption>
      </figure>
    </section>
  );
}

function DataTable({ caption, columns, rows, total, empty = t('No records in this selection.') }) {
  const scroller = useRef(null);
  if (!rows.length) return <p className="analytics-empty">{empty}</p>;
  return (
    <div className="analytics-table" ref={scroller} tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{columns.map((column) => <th key={column} scope="col">{t(column)}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, cell) => cell === 0 ? <th key={cell} scope="row">{value}</th> : <td key={cell}>{value}</td>)}</tr>)}</tbody>
        {total && <tfoot><tr>{total.map((value, cell) => cell === 0 ? <th key={cell} scope="row">{value}</th> : <td key={cell}>{value}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

function Estimates({ report, filters, change, loadWeather, weatherState }) {
  const forecast = report.forecast;
  const chartData = forecast.status === 'estimate' ? forecast.days.map((day) => ({ ...day, range: [day.expected - day.low, day.high - day.expected] })) : [];
  return (
    <section className="analytics-estimates" aria-labelledby="estimates-title">
      <div className="estimates-head">
        <h2 id="estimates-title">{t("Estimates")}</h2>
        <Pill tone="peach" dot>{t("Projection, not an observed result")}</Pill>
      </div>
      <div className="analytics-grid">
        <section className="panel analytics-panel" aria-labelledby="runout-title">
          <div className="section-head"><div><h2 id="runout-title">{t("When stock may run out")}</h2>
            <p>{t("Available stock ÷ items delivered per day in the observed window.")}</p></div></div>
          <ul className="runout-list">
            {report.runout.map((row) => (
              <li key={row.item}>
                <div><strong>{t(row.item)}</strong><span>{t('{available} available · {needed} still needed · {perDay} a day', { available: row.available, needed: row.uncovered, perDay: row.perDay })}</span></div>
                {row.status === 'estimate' ? <Pill tone={row.daysLeft < 7 ? 'red' : row.daysLeft < 21 ? 'peach' : 'mint'} dot>{t('About {daysLeft} days · {date}', { daysLeft: row.daysLeft, date: formatDay(row.date) })}</Pill>
                  : row.status === 'short' ? <Pill tone="red" dot>{t("Already short")}</Pill> : <Pill tone="neutral">{t("Not enough data")}</Pill>}
                {row.note && <p>{tm(row.note)}</p>}
              </li>
            ))}
            {!report.runout.length && <li><p>{t("No stock or requests match these filters.")}</p></li>}
          </ul>
        </section>

        <section className="panel analytics-panel" aria-labelledby="forecast-title">
          <div className="section-head"><div><h2 id="forecast-title">{t("Seven-day demand forecast")}</h2><p>{tm(forecast.method)}</p></div></div>
          <div className="scenario-row">
            <div className="segmented" role="group" aria-label={t("Weather scenario")}>
              {Object.entries(SCENARIOS).map(([key, entry]) => <button key={key} type="button" aria-pressed={filters.scenario === key}
                className={filters.scenario === key ? 'segment-on' : undefined} title={`×${formatNumber(entry.multiplier)} · ${t(entry.rule)}`}
                onClick={() => change({ scenario: key })}>{t(entry.label)}</button>)}
              <button type="button" aria-pressed={filters.scenario === 'weather'} className={filters.scenario === 'weather' ? 'segment-on' : undefined}
                disabled={weatherState?.loading} onClick={loadWeather}>{weatherState?.loading ? t('Loading weather…') : t('Use forecast weather')}</button>
            </div>
            {weatherState?.error && <ErrorMessage message={tm(weatherState.error)} />}
            {filters.scenario === 'weather' && weatherState?.at && <p className="analytics-note">{t('Night minimums for {place}, from Open-Meteo, fetched {time}.', { place: t(weatherState.place), time: dateTime(weatherState.at, { hour: '2-digit', minute: '2-digit' }) })} <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></p>}
          </div>
          {forecast.status !== 'estimate' ? <div className="forecast-empty" role="status"><strong>{t("Not enough history for a forecast.")}</strong><p>{tm(forecast.reason)}</p></div> : <>
            <figure className="chart-figure">
              <div className="chart-frame" aria-hidden="true">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart accessibilityLayer={false} data={chartData} margin={{ top: 18, right: 8, bottom: 0, left: -12 }}>
                    <defs>
                      <pattern id="estimate-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <rect width="6" height="6" fill={SERIES.estimate} /><line x1="0" y1="0" x2="0" y2="6" stroke={SERIES.estimateInk} strokeWidth="1.4" />
                      </pattern>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#efecf3" />
                    <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={44} />
                    <Tooltip content={<ForecastTooltip />} cursor={{ fill: '#f3eff9' }} />
                    <Bar isAnimationActive={animate} dataKey="expected" name={t("Expected items (estimate)")} fill="url(#estimate-hatch)" stroke={SERIES.estimateInk} strokeDasharray="4 3" radius={[4, 4, 0, 0]} maxBarSize={36}>
                      <ErrorBar dataKey="range" width={6} stroke="#201b2b" strokeWidth={1.4} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption>{t('Estimate: about {expected} items requested over the next seven days (range {low}–{high}), from a baseline of {baseline} a day over {historyDays} days of history. Hatched bars are estimates; lines show the low–high range.', { expected: forecast.total.expected, low: forecast.total.low, high: forecast.total.high, baseline: forecast.baseline, historyDays: forecast.historyDays })}</figcaption>
            </figure>
            <DataTable caption={t("Seven-day forecast")} columns={[msg('Date'), msg('Scenario'), msg('Night min'), msg('Expected'), msg('Range')]}
              rows={forecast.days.map((day) => [formatDay(day.day), t(SCENARIOS[day.scenario].label) + (day.assumed ? ' ' + t('(assumed)') : ''), day.minimum === undefined ? '—' : `${formatNumber(day.minimum)} °C`, formatNumber(day.expected), `${formatNumber(day.low)}–${formatNumber(day.high)}`])} />
          </>}
        </section>
      </div>
    </section>
  );
}

function ForecastTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const day = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <p>{t('{date} · estimate', { date: longDay.format(asDate(day.day)) })}</p>
      <p><strong>{formatNumber(day.expected)}</strong> {t('items expected ({low}–{high})', { low: day.low, high: day.high })}</p>
      <p>{t(SCENARIOS[day.scenario].label)} ×{formatNumber(day.multiplier)}{day.minimum !== undefined && ` · ${formatNumber(day.minimum)} °C`}</p>
    </div>
  );
}

function dailySummary(report) {
  const busiest = [...report.daily].sort((a, b) => b.delivered - a.delivered)[0];
  if (!report.totals.donated && !report.totals.delivered) return t('No donations or deliveries were recorded from {from} to {to}.', { from: report.range.from, to: report.range.to });
  return tn(report.range.days, 'Over {count} day, {donated} items were donated and {delivered} delivered.', 'Over {count} days, {donated} items were donated and {delivered} delivered.', { donated: report.totals.donated, delivered: report.totals.delivered })
    + (busiest?.delivered ? ' ' + t('The busiest delivery day was {day} with {count} items.', { day: longDay.format(asDate(busiest.day)), count: busiest.delivered }) : '');
}

function prioritySummary(report) {
  const parts = report.priorities.filter((row) => row.requests).map((row) => t('{priority}: {fulfilled} fulfilled, {onTime} on time', { priority: t(row.priority), fulfilled: show(row.fulfilment, '%'), onTime: show(row.onTime, '%') })
    + (row.firstDeliveryHours !== null ? ', ' + t('first delivery after a median {hours} hours', { hours: row.firstDeliveryHours }) : ''));
  return parts.length ? parts.join('. ') + '.' : t('No requests were created in this window.');
}
