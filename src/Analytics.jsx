import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ErrorBar, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarRange, ChartColumn, CloudSnow, Download, FileText, FlaskConical, Info, RotateCcw, TriangleAlert, Users } from 'lucide-react';
import { SCENARIOS, addDays } from '../server/analytics.mjs';
import { analyticsCsv, analyticsPdf, dataLabel } from '../server/analytics-export.mjs';
import { Button, Empty, ErrorMessage, Pill, Select } from './ui.jsx';

// Categorical slots 1 and 2 of the validated reference palette (blue, orange) and a muted estimate fill.
const SERIES = { first: '#257de0', second: '#f47230', estimate: '#b9b0cc', estimateInk: '#6d5f86' };
const PRESETS = [7, 14, 30, 90];
// Bars grow into place unless the reader asked the system for reduced motion.
const animate = typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const number = new Intl.NumberFormat('en-IN');
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const asDate = (day) => new Date(day + 'T00:00:00Z');
const formatDay = (day) => shortDay.format(asDate(day));
const show = (value, unit) => value === null || value === undefined ? 'n/a' : unit === '%' ? `${value}%` : unit === 'min' ? `${value} min` : number.format(value);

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
    const error = new Error(data.error || 'Analytics could not load. Check your connection and try again.');
    error.status = response.status;
    throw error;
  }
  return data.analytics;
}

// Where the drive is: the average of its public area points, or central Delhi.
function driveCentre(workspace) {
  const points = [...workspace.requests, ...workspace.stock].map((entry) => entry.mapPoint).filter(Boolean);
  if (!points.length) return { lat: 28.61, lon: 77.21, label: 'Delhi NCR (default)' };
  const mean = (index) => points.reduce((total, point) => total + point[index], 0) / points.length;
  return { lat: Number(mean(0).toFixed(2)), lon: Number(mean(1).toFixed(2)), label: 'the drive’s area' };
}

export default function Analytics({ workspace, id, create, busy }) {
  const today = useMemo(() => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), []);
  const [preset, setPreset] = useState(14);
  const [filters, setFilters] = useState({ from: addDays(today, -13), to: today, item: '', shelter: '', locality: '', scenario: 'typical', weather: [] });
  const [report, setReport] = useState(() => JSON.parse(sessionStorage.getItem('analytics-' + id) || 'null'));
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
        setReport(next);
        setError(null);
        setStale(false);
        sessionStorage.setItem('analytics-' + id, JSON.stringify(next));
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(failure);
        setStale(!failure.status);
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
      setWeatherState({ error: 'The weather forecast is unavailable. Choose a fixed scenario instead.' });
    }
  }

  const exportName = (extension) => `warmroute-analytics-${report.range.from}-to-${report.range.to}.${extension}`;
  const exportCsv = () => download(exportName('csv'), ['\uFEFF', analyticsCsv(report)], 'text/csv;charset=utf-8');
  const exportPdf = () => download(exportName('pdf'), [analyticsPdf(report)], 'application/pdf');

  if (!report) {
    return <section className="panel loading-state" aria-live="polite">
      <h1>Analytics</h1>
      {error ? <><ErrorMessage message={error.message} /><Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button></> : <p>Loading drive analytics…</p>}
    </section>;
  }
  const metric = Object.fromEntries(report.metrics.map((entry) => [entry.id, entry]));
  const isSample = /synthetic/i.test(report.title ?? '');

  return (
    <div className={`analytics ${loading ? 'analytics-loading' : ''}`} aria-busy={loading}>
      <div className="view-heading">
        <div><h1>Analytics</h1><p>Observed results from this drive’s records. Estimates are kept separate and labelled.</p></div>
        <div className="record-actions">
          <Button icon={Download} onClick={exportCsv}>Export CSV</Button>
          <Button icon={FileText} onClick={exportPdf}>Export PDF</Button>
        </div>
      </div>

      {report.synthetic && <div className="analytics-banner" role="note">
        <FlaskConical size={18} aria-hidden="true" />
        <p><strong>{isSample ? 'Synthetic sample history.' : 'Demo data.'}</strong> {dataLabel(report).replace(/^Demo or synthetic sample data\. /, '')}</p>
        {!isSample && create && <Button disabled={busy} onClick={() => create('history')}>Open a 4-week sample</Button>}
      </div>}

      <section className="analytics-filters" aria-label="Analytics filters">
        <div className="segmented" role="group" aria-label="Date range">
          {PRESETS.map((days) => <button key={days} type="button" aria-pressed={preset === days} className={preset === days ? 'segment-on' : undefined}
            onClick={() => choosePreset(days)}>{days} days</button>)}
        </div>
        <label className="analytics-date"><span>From</span>
          <input type="date" value={filters.from} max={filters.to} onChange={(event) => { if (event.target.value) { setPreset(null); change({ from: event.target.value }); } }} /></label>
        <label className="analytics-date"><span>To</span>
          <input type="date" value={filters.to} min={filters.from} max={today} onChange={(event) => { if (event.target.value) { setPreset(null); change({ to: event.target.value }); } }} /></label>
        <Select aria-label="Filter by item" value={filters.item} onChange={(event) => change({ item: event.target.value })}>
          <option value="">All items</option>{report.options.items.map((item) => <option key={item}>{item}</option>)}
        </Select>
        <Select aria-label="Filter by shelter" value={filters.shelter} onChange={(event) => change({ shelter: event.target.value })}>
          <option value="">All shelters</option>{report.options.shelters.map((name) => <option key={name}>{name}</option>)}
        </Select>
        <Select aria-label="Filter by locality" value={filters.locality} onChange={(event) => change({ locality: event.target.value })}>
          <option value="">All localities</option>{report.options.localities.map((name) => <option key={name}>{name}</option>)}
        </Select>
        {(filters.item || filters.shelter || filters.locality || preset !== 14) && <Button icon={RotateCcw} onClick={() => {
          setPreset(14);
          change({ from: addDays(today, -13), to: today, item: '', shelter: '', locality: '' });
        }}>Reset</Button>}
      </section>
      <p className="analytics-window" role="status"><CalendarRange size={15} aria-hidden="true" />
        Observed window: {longDay.format(asDate(report.range.from))} to {longDay.format(asDate(report.range.to))} (IST, {report.range.days} {report.range.days === 1 ? 'day' : 'days'})
        {loading && ' · updating…'}</p>
      {error && <div className="analytics-error"><ErrorMessage message={stale ? `${error.message} Showing the report generated ${new Date(report.generatedAt).toLocaleString('en-IN')}.` : error.message} />
        <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button></div>}

      <section className="stats analytics-stats" aria-label="Observed results">
        {['delivered', 'donated', 'fulfilment', 'onTime', 'pickupTime', 'deliveryTime', 'expiries', 'utilisation'].map((key) => <Metric key={key} metric={metric[key]} />)}
      </section>

      <ChartPanel title="Daily donations and deliveries" id="daily" icon={ChartColumn}
        summary={dailySummary(report)}
        table={<DataTable caption="Items per day" columns={['Date', 'Donated', 'Delivered', 'Requested', 'Claims', 'Expired or missed']}
          rows={report.daily.map((day) => [formatDay(day.day), day.donated, day.delivered, day.requested, day.claims, day.expiries])}
          total={['Total', report.totals.donated, report.totals.delivered, report.totals.requested, report.totals.claims, report.totals.expired + report.totals.missed]} />}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={report.daily} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="#efecf3" />
            <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} minTickGap={12} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={44} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f3eff9' }} />
            <Legend content={<ChartLegend items={[['Items donated', SERIES.first], ['Items delivered', SERIES.second]]} />} />
            <Bar isAnimationActive={animate} dataKey="donated" name="Items donated" fill={SERIES.first} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar isAnimationActive={animate} dataKey="delivered" name="Items delivered" fill={SERIES.second} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </ChartPanel>

      <div className="analytics-grid">
        <ChartPanel title="Urgent and normal requests" id="priorities" icon={TriangleAlert}
          note="Requests created in the window; delivered so far."
          summary={prioritySummary(report)}
          table={<DataTable caption="Requests by priority" columns={['Priority', 'Requests', 'Requested', 'Delivered', 'Fulfilled', 'On time', 'Hours to first delivery']}
            rows={report.priorities.map((row) => [row.priority, row.requests, row.requested, row.delivered, show(row.fulfilment, '%'), show(row.onTime, '%'), show(row.firstDeliveryHours)])} />}>
          {report.priorities.some((row) => row.requests) ? <ResponsiveContainer width="100%" height={230}>
            <BarChart data={report.priorities.map((row) => ({ ...row, fulfilment: row.fulfilment ?? 0, onTime: row.onTime ?? 0 }))} margin={{ top: 18, right: 8, bottom: 0, left: -12 }} barGap={2}>
              <CartesianGrid vertical={false} stroke="#efecf3" />
              <XAxis dataKey="priority" tick={{ fontSize: 12, fill: '#4d3b60' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} />
              <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={48} />
              <Tooltip content={<ChartTooltip unit="%" />} cursor={{ fill: '#f3eff9' }} />
              <Legend content={<ChartLegend items={[['Fulfilled', SERIES.first], ['On time', SERIES.second]]} />} />
              <Bar isAnimationActive={animate} dataKey="fulfilment" name="Fulfilled" fill={SERIES.first} radius={[4, 4, 0, 0]} maxBarSize={34}>
                <LabelList dataKey="fulfilment" position="top" formatter={(value) => `${value}%`} style={{ fontSize: 11, fill: '#201b2b' }} />
              </Bar>
              <Bar isAnimationActive={animate} dataKey="onTime" name="On time" fill={SERIES.second} radius={[4, 4, 0, 0]} maxBarSize={34}>
                <LabelList dataKey="onTime" position="top" formatter={(value) => `${value}%`} style={{ fontSize: 11, fill: '#201b2b' }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer> : <Empty title="No requests in this window" description="Widen the date range or clear a filter." />}
        </ChartPanel>

        <section className="panel analytics-panel" aria-labelledby="shortage-title">
          <div className="section-head"><div><h2 id="shortage-title"><CloudSnow size={18} aria-hidden="true" />Shortages now</h2>
            <p>Uncovered need against inspected stock in the same locality, as of {new Date(report.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.</p></div></div>
          <DataTable caption="Shortages by locality and item" columns={['Locality', 'Item', 'Need', 'In locality', 'Short']}
            rows={report.shortages.slice(0, 8).map((row) => [row.locality, row.item, row.need, row.available, row.shortage ? <strong key="s" className="short">{row.shortage}</strong> : '0'])}
            empty="Every open request is covered." />
        </section>
      </div>

      <div className="analytics-grid">
        <section className="panel analytics-panel" aria-labelledby="shelter-title">
          <div className="section-head"><div><h2 id="shelter-title">Shelter fulfilment</h2><p>Requests created in the window, lowest fulfilment first.</p></div></div>
          <DataTable caption="Fulfilment by shelter" columns={['Shelter', 'Requested', 'Delivered', 'Fulfilled']}
            rows={report.shelters.map((row) => [<span key="n">{row.name}<small>{row.area}</small></span>, row.requested, row.delivered, <Meter key="m" value={row.fulfilment} />])}
            empty="No shelter requests were created in this window." />
        </section>
        <section className="panel analytics-panel" aria-labelledby="volunteer-title">
          <div className="section-head"><div><h2 id="volunteer-title"><Users size={18} aria-hidden="true" />Volunteers</h2>
            <p>Trips claimed in the window. Load factor = items claimed ÷ carrying capacity offered.</p></div></div>
          <DataTable caption="Volunteer utilisation" columns={['Volunteer', 'Trips', 'Done', 'Items', 'Load factor', 'On time']}
            rows={report.volunteers.rows.map((row) => [row.name, row.trips, row.completed, row.items, <Meter key="m" value={row.loadFactor} />, show(row.onTime, '%')])}
            empty="No trips were claimed in this window." />
          {report.volunteers.idle.length > 0 && <p className="analytics-note">Available but without a trip: {report.volunteers.idle.join(', ')}.</p>}
        </section>
      </div>

      <Estimates report={report} filters={filters} change={change} loadWeather={loadWeather} weatherState={weatherState} />

      <section className="panel analytics-panel analytics-notes" aria-labelledby="notes-title">
        <div className="section-head"><div><h2 id="notes-title"><Info size={18} aria-hidden="true" />About these figures</h2></div></div>
        <ul>{report.notes.map((note) => <li key={note}>{note}</li>)}
          <li>Times are India Standard Time. Each figure’s calculation is under “How is this calculated?”.</li></ul>
      </section>
    </div>
  );
}

function Metric({ metric }) {
  return (
    <article className="stat-card analytics-metric">
      <div className="stat-top"><span>{metric.label}</span></div>
      <strong>{show(metric.value, metric.unit)}</strong>
      <p>{CAPTIONS[metric.id] ?? metric.unit}</p>
      <details><summary>How is this calculated?</summary><p>{metric.calculation}</p><p>Window: {metric.window}.</p></details>
    </article>
  );
}

const CAPTIONS = { delivered: 'accepted by shelters', donated: 'logged or pledged', fulfilment: 'of items requested in the window',
  onTime: 'of items with a deadline', pickupTime: 'median, claim to collection', deliveryTime: 'median, collection to receipt',
  expiries: 'expired or missed pickups', utilisation: 'of carrying capacity used' };

// Legend in series order (Recharts sorts by name). Swatches mirror the bars.
function ChartLegend({ items }) {
  return <ul className="chart-legend">{items.map(([name, fill]) => <li key={name}><i style={{ background: fill }} aria-hidden="true" />{name}</li>)}</ul>;
}

function Meter({ value }) {
  if (value === null || value === undefined) return <span className="muted">n/a</span>;
  return <span className="meter"><span className="meter-track" aria-hidden="true"><i style={{ width: `${Math.min(100, value)}%` }} /></span>{value}%</span>;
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
        <Button aria-expanded={tableView} aria-controls={id + '-view'} onClick={() => setTableView(!tableView)}>{tableView ? 'Show chart' : 'Show table'}</Button>
      </div>
      <figure className="chart-figure" id={id + '-view'}>
        {tableView ? table : <div className="chart-frame" aria-hidden="true">{children}</div>}
        <figcaption>{summary}</figcaption>
      </figure>
    </section>
  );
}

function DataTable({ caption, columns, rows, total, empty = 'No records in this selection.' }) {
  const scroller = useRef(null);
  if (!rows.length) return <p className="analytics-empty">{empty}</p>;
  return (
    <div className="analytics-table" ref={scroller} tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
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
        <h2 id="estimates-title">Estimates</h2>
        <Pill tone="peach" dot>Projection, not an observed result</Pill>
      </div>
      <div className="analytics-grid">
        <section className="panel analytics-panel" aria-labelledby="runout-title">
          <div className="section-head"><div><h2 id="runout-title">When stock may run out</h2>
            <p>Available stock ÷ items delivered per day in the observed window.</p></div></div>
          <ul className="runout-list">
            {report.runout.map((row) => (
              <li key={row.item}>
                <div><strong>{row.item}</strong><span>{number.format(row.available)} available · {number.format(row.uncovered)} still needed · {row.perDay} a day</span></div>
                {row.status === 'estimate' ? <Pill tone={row.daysLeft < 7 ? 'red' : row.daysLeft < 21 ? 'peach' : 'mint'} dot>About {row.daysLeft} days · {formatDay(row.date)}</Pill>
                  : row.status === 'short' ? <Pill tone="red" dot>Already short</Pill> : <Pill tone="neutral">Not enough data</Pill>}
                {row.note && <p>{row.note}</p>}
              </li>
            ))}
            {!report.runout.length && <li><p>No stock or requests match these filters.</p></li>}
          </ul>
        </section>

        <section className="panel analytics-panel" aria-labelledby="forecast-title">
          <div className="section-head"><div><h2 id="forecast-title">Seven-day demand forecast</h2><p>{forecast.method}</p></div></div>
          <div className="scenario-row">
            <div className="segmented" role="group" aria-label="Weather scenario">
              {Object.entries(SCENARIOS).map(([key, entry]) => <button key={key} type="button" aria-pressed={filters.scenario === key}
                className={filters.scenario === key ? 'segment-on' : undefined} title={`×${entry.multiplier} · ${entry.rule}`}
                onClick={() => change({ scenario: key })}>{entry.label}</button>)}
              <button type="button" aria-pressed={filters.scenario === 'weather'} className={filters.scenario === 'weather' ? 'segment-on' : undefined}
                disabled={weatherState?.loading} onClick={loadWeather}>{weatherState?.loading ? 'Loading weather…' : 'Use forecast weather'}</button>
            </div>
            {weatherState?.error && <ErrorMessage message={weatherState.error} />}
            {filters.scenario === 'weather' && weatherState?.at && <p className="analytics-note">Night minimums for {weatherState.place} from <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>, fetched {new Date(weatherState.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.</p>}
          </div>
          {forecast.status !== 'estimate' ? <div className="forecast-empty" role="status"><strong>Not enough history for a forecast.</strong><p>{forecast.reason}</p></div> : <>
            <figure className="chart-figure">
              <div className="chart-frame" aria-hidden="true">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={chartData} margin={{ top: 18, right: 8, bottom: 0, left: -12 }}>
                    <defs>
                      <pattern id="estimate-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <rect width="6" height="6" fill={SERIES.estimate} /><line x1="0" y1="0" x2="0" y2="6" stroke={SERIES.estimateInk} strokeWidth="1.4" />
                      </pattern>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#efecf3" />
                    <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={{ stroke: '#d9d3e1' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6a6377' }} tickLine={false} axisLine={false} width={44} />
                    <Tooltip content={<ForecastTooltip />} cursor={{ fill: '#f3eff9' }} />
                    <Bar isAnimationActive={animate} dataKey="expected" name="Expected items (estimate)" fill="url(#estimate-hatch)" stroke={SERIES.estimateInk} strokeDasharray="4 3" radius={[4, 4, 0, 0]} maxBarSize={36}>
                      <ErrorBar dataKey="range" width={6} stroke="#201b2b" strokeWidth={1.4} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption>Estimate: about {number.format(forecast.total.expected)} items requested over the next seven days (range {number.format(forecast.total.low)}–{number.format(forecast.total.high)}),
                from a baseline of {forecast.baseline} a day over {forecast.historyDays} days of history. Hatched bars are estimates; lines show the low–high range.</figcaption>
            </figure>
            <DataTable caption="Seven-day forecast" columns={['Date', 'Scenario', 'Night min', 'Expected', 'Range']}
              rows={forecast.days.map((day) => [formatDay(day.day), SCENARIOS[day.scenario].label + (day.assumed ? ' (assumed)' : ''), day.minimum === undefined ? '—' : `${day.minimum} °C`, day.expected, `${day.low}–${day.high}`])} />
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
      <p>{longDay.format(asDate(day.day))} · estimate</p>
      <p><strong>{day.expected}</strong> items expected ({day.low}–{day.high})</p>
      <p>{SCENARIOS[day.scenario].label} ×{day.multiplier}{day.minimum !== undefined && ` · ${day.minimum} °C`}</p>
    </div>
  );
}

function dailySummary(report) {
  const busiest = [...report.daily].sort((a, b) => b.delivered - a.delivered)[0];
  if (!report.totals.donated && !report.totals.delivered) return `No donations or deliveries were recorded from ${report.range.from} to ${report.range.to}.`;
  return `Over ${report.range.days} ${report.range.days === 1 ? 'day' : 'days'}, ${number.format(report.totals.donated)} items were donated and ${number.format(report.totals.delivered)} delivered.`
    + (busiest?.delivered ? ` The busiest delivery day was ${longDay.format(asDate(busiest.day))} with ${number.format(busiest.delivered)} items.` : '');
}

function prioritySummary(report) {
  const parts = report.priorities.filter((row) => row.requests).map((row) => `${row.priority}: ${show(row.fulfilment, '%')} fulfilled, ${show(row.onTime, '%')} on time`
    + (row.firstDeliveryHours !== null ? `, first delivery after a median ${row.firstDeliveryHours} hours` : ''));
  return parts.length ? parts.join('. ') + '.' : 'No requests were created in this window.';
}
