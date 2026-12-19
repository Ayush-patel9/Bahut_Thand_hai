// Drive analytics, computed on every request from the stored ledger and never stored: the figures cannot drift
// from the receipts they summarise. The module is pure so the server, the browser exports and the tests share it.
//
// Two kinds of figure are kept apart everywhere:
//   observed  – counted from dated records inside the selected range, or from the ledger as it stands now;
//   estimated – the run-out dates and the seven-day forecast, always labelled as estimates with their method.
import { DomainError, PRIORITIES, workspaceView } from './domain.mjs';

const DAY = 86_400_000;
const IST = 330 * 60_000;
export const MAX_RANGE_DAYS = 90;
export const DEFAULT_RANGE_DAYS = 14;
export const FORECAST_DAYS = 7;
export const FORECAST_HISTORY_DAYS = 28;
// A forecast needs a week of history and at least three days on which demand was recorded.
export const MIN_HISTORY_DAYS = 7;
export const MIN_ACTIVE_DAYS = 3;

// Weather scenarios scale the baseline. The multipliers are planning assumptions, not measurements, and are shown as such.
export const SCENARIOS = {
  mild: { label: 'Mild nights', multiplier: 0.85, rule: 'night minimum above 15 °C' },
  typical: { label: 'Typical winter', multiplier: 1, rule: 'night minimum 10–15 °C' },
  cold: { label: 'Cold wave', multiplier: 1.3, rule: 'night minimum 4–10 °C' },
  severe: { label: 'Severe cold wave', multiplier: 1.6, rule: 'night minimum below 4 °C' },
};
export const scenarioFor = (minimum) => minimum < 4 ? 'severe' : minimum < 10 ? 'cold' : minimum <= 15 ? 'typical' : 'mild';

/** Calendar day in India time (the drive's operating time zone), as YYYY-MM-DD. */
export const dayOf = (iso) => new Date(Date.parse(iso) + IST).toISOString().slice(0, 10);
export const addDays = (day, count) => new Date(Date.parse(day + 'T00:00:00Z') + count * DAY).toISOString().slice(0, 10);
const spanDays = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const rate = (part, whole) => whole > 0 ? round((part / whole) * 100) : null;

function percentile(values, share) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * share;
  const low = Math.floor(index);
  return round(sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low));
}
const timing = (minutes) => ({ count: minutes.length, median: percentile(minutes, 0.5), p90: percentile(minutes, 0.9) });

function text(value, label, max) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new DomainError(`${label} filter is invalid.`);
  return value.trim();
}

/** Validates filters from the browser. Unknown or malformed input is refused rather than guessed at. */
export function readFilters(input = {}, now = new Date().toISOString()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DomainError('Send the analytics filters as an object.');
  const today = dayOf(now);
  const to = input.to === undefined || input.to === '' ? today : input.to;
  if (!isDay(to)) throw new DomainError('Choose a valid end date.');
  if (to > today) throw new DomainError('The end date cannot be in the future.');
  const from = input.from === undefined || input.from === '' ? addDays(to, -(DEFAULT_RANGE_DAYS - 1)) : input.from;
  if (!isDay(from)) throw new DomainError('Choose a valid start date.');
  if (from > to) throw new DomainError('The start date must be on or before the end date.');
  if (spanDays(from, to) > MAX_RANGE_DAYS) throw new DomainError(`Choose a range of at most ${MAX_RANGE_DAYS} days.`);
  const scenario = input.scenario ?? 'typical';
  if (scenario !== 'weather' && (typeof scenario !== 'string' || !Object.hasOwn(SCENARIOS, scenario))) {
    throw new DomainError('Choose a weather scenario.');
  }
  let weather = [];
  if (input.weather !== undefined && input.weather !== null) {
    if (!Array.isArray(input.weather) || input.weather.length > FORECAST_DAYS) throw new DomainError('Weather must list up to seven days.');
    weather = input.weather.map((entry) => {
      if (!entry || !isDay(entry.day) || typeof entry.minimum !== 'number' || !Number.isFinite(entry.minimum) || Math.abs(entry.minimum) > 60) {
        throw new DomainError('Each weather day needs a date and a night minimum in °C.');
      }
      return { day: entry.day, minimum: round(entry.minimum) };
    });
  }
  if (scenario === 'weather' && !weather.length) throw new DomainError('Load the weather forecast or choose a fixed scenario.');
  return { from, to, item: text(input.item, 'Item', 30), shelter: text(input.shelter, 'Shelter', 80),
    locality: text(input.locality, 'Locality', 60), scenario, weather };
}

const deliveredAt = (pickup) => pickup.receipt?.at ?? pickup.updatedAt;
const receivedOf = (pickup) => pickup.received ?? pickup.quantity;

/**
 * Builds the analytics report for one drive.
 * @param state the stored workspace document
 * @param filters output of readFilters
 * @param now ISO time the report is produced at
 */
export function analyticsReport(state, filters, now = new Date().toISOString()) {
  const view = workspaceView(state, undefined, now);
  const today = dayOf(now);
  const { from, to } = filters;
  const inRange = (iso) => Boolean(iso) && dayOf(iso) >= from && dayOf(iso) <= to;
  const requestById = new Map(view.requests.map((entry) => [entry.id, entry]));
  const stockById = new Map(view.stock.map((entry) => [entry.id, entry]));

  // Filters. A shelter filter narrows requests and the pickups that serve them. Donations are not tied to a shelter,
  // so the shelter filter leaves them unchanged (the report says so).
  const requestMatches = (request) => Boolean(request) && (!filters.item || request.item === filters.item)
    && (!filters.locality || same(request.area, filters.locality)) && (!filters.shelter || same(request.name, filters.shelter));
  const stockMatches = (entry) => (!filters.item || entry.item === filters.item) && (!filters.locality || same(entry.area, filters.locality));
  const requests = view.requests.filter(requestMatches);
  const pickups = view.pickups.filter((pickup) => requestMatches(requestById.get(pickup.requestId)));
  const lots = view.stock.filter(stockMatches);
  // A reroute replaces the original pickup with its legs. Group by the original ID before applying request filters.
  const tripsById = new Map();
  for (const pickup of view.pickups) {
    const root = pickup.revision?.rootId ?? pickup.id;
    const legs = tripsById.get(root) ?? [];
    legs.push(pickup);
    tripsById.set(root, legs);
  }
  const trips = [...tripsById].flatMap(([root, legs]) => {
    const original = legs.find((leg) => !leg.revision || leg.revision.previousId === root) ?? legs[0];
    const requestId = original.revision?.rootRequestId ?? original.revision?.fromRequestId ?? original.requestId;
    return requestMatches(requestById.get(requestId)) ? [{ original, legs }] : [];
  });
  const claims = trips.filter(({ original }) => inRange(original.claimedAt));

  // Daily series for the selected range.
  const days = Array.from({ length: spanDays(from, to) }, (_, index) => addDays(from, index));
  const daily = new Map(days.map((day) => [day, { day, donated: 0, delivered: 0, requested: 0, claims: 0, expiries: 0 }]));
  const bump = (iso, key, amount) => { if (inRange(iso)) daily.get(dayOf(iso))[key] += amount; };
  const undated = { stock: 0, requests: 0, pickups: 0 };
  for (const lot of lots) {
    if (lot.createdAt) bump(lot.createdAt, 'donated', lot.loggedQuantity ?? lot.quantity);
    else undated.stock += 1;
  }
  for (const pledge of view.pledges ?? []) {
    const lot = stockById.get(pledge.stockId);
    if (pledge.status === 'received' && pledge.receivedAt && lot && stockMatches(lot)) bump(pledge.receivedAt, 'donated', pledge.accepted ?? 0);
  }
  for (const request of requests) {
    if (request.createdAt) bump(request.createdAt, 'requested', request.quantity);
    else undated.requests += 1;
  }
  for (const pickup of pickups) {
    if (pickup.status === 'delivered') bump(deliveredAt(pickup), 'delivered', receivedOf(pickup));
    if (pickup.expiredAt) bump(pickup.expiredAt, 'expiries', 1);
    if (pickup.missedAt) bump(pickup.missedAt, 'expiries', 1);
  }
  for (const { original } of claims) bump(original.claimedAt, 'claims', 1);
  undated.pickups = trips.filter(({ original }) => !original.claimedAt && original.status !== 'open').length;
  const series = [...daily.values()];

  // Deliveries inside the range: timing and punctuality.
  const hasDelivery = (pickup) => pickup.status === 'delivered' && receivedOf(pickup) > 0;
  const deliveries = pickups.filter((pickup) => hasDelivery(pickup) && inRange(deliveredAt(pickup)));
  const deadlineOf = (pickup) => pickup.receipt ? pickup.receipt.deadline : requestById.get(pickup.requestId)?.neededBy;
  const dated = deliveries.filter((pickup) => deadlineOf(pickup));
  const onTimeUnits = sum(dated.filter((pickup) => deliveredAt(pickup) <= deadlineOf(pickup)), receivedOf);
  const datedUnits = sum(dated, receivedOf);
  const minutesBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / 60_000;
  const pickupMinutes = trips.map(({ original }) => original)
    .filter((pickup) => pickup.claimedAt && inRange(pickup.collectedAt))
    .map((pickup) => minutesBetween(pickup.claimedAt, pickup.collectedAt));
  const deliveryMinutes = deliveries.filter((pickup) => pickup.collectedAt).map((pickup) => minutesBetween(pickup.collectedAt, deliveredAt(pickup)));
  const expired = pickups.filter((pickup) => inRange(pickup.expiredAt)).length;
  const missed = pickups.filter((pickup) => inRange(pickup.missedAt)).length;

  // Requests created in the range form the cohort for fulfilment and the priority comparison.
  const cohort = requests.filter((request) => inRange(request.createdAt));
  const deliveriesFor = new Map();
  for (const pickup of pickups) {
    if (!hasDelivery(pickup)) continue;
    if (!deliveriesFor.has(pickup.requestId)) deliveriesFor.set(pickup.requestId, []);
    deliveriesFor.get(pickup.requestId).push(pickup);
  }
  const shelterRows = new Map();
  for (const request of cohort) {
    const key = request.name.trim().toLowerCase() + '\u0000' + request.area.trim().toLowerCase();
    const row = shelterRows.get(key) ?? { name: request.name, area: request.area, requests: 0, requested: 0, delivered: 0 };
    row.requests += 1;
    row.requested += request.quantity;
    row.delivered += request.delivered;
    shelterRows.set(key, row);
  }
  const shelters = [...shelterRows.values()].map((row) => ({ ...row, fulfilment: rate(row.delivered, row.requested) }))
    .sort((a, b) => (a.fulfilment ?? 0) - (b.fulfilment ?? 0) || b.requested - a.requested || a.name.localeCompare(b.name));

  const priorities = PRIORITIES.map((priority) => {
    const group = cohort.filter((request) => request.priority === priority);
    const served = group.flatMap((request) => deliveriesFor.get(request.id) ?? []);
    const withDeadline = served.filter((pickup) => deadlineOf(pickup));
    const firstHours = group.map((request) => {
      const times = (deliveriesFor.get(request.id) ?? []).map(deliveredAt).sort();
      return times.length ? minutesBetween(request.createdAt, times[0]) / 60 : null;
    }).filter((value) => value !== null);
    const requested = sum(group, (request) => request.quantity);
    const delivered = sum(group, (request) => request.delivered);
    return { priority, requests: group.length, requested, delivered, fulfilment: rate(delivered, requested),
      onTime: rate(sum(withDeadline.filter((pickup) => deliveredAt(pickup) <= deadlineOf(pickup)), receivedOf), sum(withDeadline, receivedOf)),
      firstDeliveryHours: percentile(firstHours, 0.5), served: firstHours.length };
  });

  // Attribute trips to the volunteer who claimed them before any handovers.
  const profiles = new Map((state.volunteers ?? []).map((profile) => [profile.actor, profile]));
  const crew = new Map();
  const claimActor = (pickup) => pickup.assignments?.[0]?.actor ?? pickup.owner;
  for (const { original, legs } of claims) {
    const owner = claimActor(original);
    const volunteer = original.assignments?.[0]?.volunteer ?? original.volunteer;
    const key = owner ?? 'name:' + volunteer.trim().toLowerCase();
    const row = crew.get(key) ?? { name: profiles.get(owner)?.name ?? volunteer, trips: 0, completed: 0, items: 0, capacity: 0, onTimeUnits: 0, datedUnits: 0 };
    const items = sum(legs, (pickup) => pickup.quantity);
    row.trips += 1;
    row.items += items;
    row.capacity += Math.max(original.capacity ?? items, items);
    if (legs.some(hasDelivery) && legs.every((leg) => ['delivered', 'returned_to_source'].includes(leg.status))) row.completed += 1;
    for (const pickup of legs.filter(hasDelivery)) {
      const deadline = deadlineOf(pickup);
      if (!deadline) continue;
      row.datedUnits += receivedOf(pickup);
      if (deliveredAt(pickup) <= deadline) row.onTimeUnits += receivedOf(pickup);
    }
    crew.set(key, row);
  }
  const volunteerRows = [...crew.values()].map(({ onTimeUnits: punctual, datedUnits: due, ...row }) => ({
    ...row, loadFactor: rate(row.items, row.capacity), onTime: rate(punctual, due),
  })).sort((a, b) => b.items - a.items || a.name.localeCompare(b.name));
  const available = [...profiles.values()].filter((profile) => profile.active !== false && profile.availability !== 'unavailable');
  const busyActors = new Set(claims.map(({ original }) => claimActor(original)).filter(Boolean));

  // Shortages now: uncovered need against stock available in the same locality, and across the drive.
  const shortageRows = new Map();
  for (const request of requests) {
    if (request.archived || request.remaining <= 0) continue;
    const key = request.area.trim().toLowerCase() + '\u0000' + request.item;
    const row = shortageRows.get(key) ?? { locality: request.area, item: request.item, need: 0, sizes: new Map() };
    row.need += request.remaining;
    const size = request.size || '';
    row.sizes.set(size, (row.sizes.get(size) ?? 0) + request.remaining);
    shortageRows.set(key, row);
  }
  const shortages = [...shortageRows.values()].map(({ sizes, ...row }) => {
    const localLots = lots.filter((lot) => !lot.archived && lot.inspected !== false && lot.item === row.item && same(lot.area, row.locality));
    let available = 0, shortage = 0;
    for (const [size, need] of sizes) {
      const matching = sum(localLots.filter((lot) => (lot.size || '') === size), (lot) => Math.max(0, lot.available));
      available += Math.min(need, matching);
      shortage += Math.max(0, need - matching);
    }
    return { ...row, available, shortage };
  }).sort((a, b) => b.shortage - a.shortage || b.need - a.need || a.locality.localeCompare(b.locality));

  // Run-out estimate per item: current available stock ÷ the average items delivered per day in the range.
  const items = [...new Set([...lots.map((lot) => lot.item), ...requests.map((request) => request.item)])].sort();
  const runout = items.map((item) => {
    const stockNow = sum(lots.filter((lot) => lot.item === item && !lot.archived && lot.inspected !== false), (lot) => Math.max(0, lot.available));
    const uncovered = sum(requests.filter((request) => request.item === item && !request.archived), (request) => request.remaining);
    const used = deliveries.filter((pickup) => requestById.get(pickup.requestId)?.item === item);
    const activeDays = new Set(used.map((pickup) => dayOf(deliveredAt(pickup)))).size;
    const perDay = round(sum(used, receivedOf) / days.length, 2);
    const base = { item, available: stockNow, uncovered, perDay, activeDays };
    if (uncovered > stockNow) return { ...base, status: 'short', note: `Already short: open requests need ${uncovered - stockNow} more than the stock on hand.` };
    if (activeDays < MIN_ACTIVE_DAYS) return { ...base, status: 'insufficient', note: `Not enough data: deliveries on ${activeDays} of the ${MIN_ACTIVE_DAYS} days needed in the range.` };
    if (perDay <= 0) return { ...base, status: 'insufficient', note: 'Not enough data: no deliveries in the range.' };
    const daysLeft = round(stockNow / perDay);
    return { ...base, status: 'estimate', daysLeft, date: addDays(today, Math.floor(daysLeft)) };
  });

  const forecast = forecastDemand(requests, filters, today);
  const donated = sum(series, (row) => row.donated);
  const delivered = sum(series, (row) => row.delivered);
  const requested = sum(series, (row) => row.requested);
  const rangeText = `${from} to ${to} (IST)`;
  const metrics = [
    { id: 'donated', label: 'Items donated', value: donated, unit: 'items', window: rangeText,
      calculation: 'Items logged at collection points on the day they were logged, plus accepted pledges on the day they were accepted. Later edits to a total are not dated, so they are not counted.' },
    { id: 'delivered', label: 'Items delivered', value: delivered, unit: 'items', window: rangeText,
      calculation: 'Items shelters accepted on deliveries recorded in the range, including any receipt corrections.' },
    { id: 'requested', label: 'Items requested', value: requested, unit: 'items', window: rangeText,
      calculation: 'Current totals of shelter requests created in the range.' },
    { id: 'fulfilment', label: 'Shelter fulfilment', value: rate(sum(cohort, (r) => r.delivered), sum(cohort, (r) => r.quantity)), unit: '%', window: `Requests created ${rangeText}, delivered so far`,
      calculation: 'Items delivered so far ÷ items requested, for requests created in the range.' },
    { id: 'onTime', label: 'On-time delivery', value: rate(onTimeUnits, datedUnits), unit: '%', window: rangeText,
      calculation: `Items delivered by the shelter’s deadline ÷ items delivered against a deadline (${datedUnits} items had one).` },
    { id: 'pickupTime', label: 'Claim to collection', value: timing(pickupMinutes).median, unit: 'min', window: rangeText,
      calculation: `Median minutes from claiming a pickup to collecting it, over ${pickupMinutes.length} collections in the range.` },
    { id: 'deliveryTime', label: 'Collection to delivery', value: timing(deliveryMinutes).median, unit: 'min', window: rangeText,
      calculation: `Median minutes from collection to the shelter’s receipt, over ${deliveryMinutes.length} deliveries in the range.` },
    { id: 'expiries', label: 'Expired or missed reservations', value: expired + missed, unit: 'pickups', window: rangeText,
      calculation: `Reservations that expired uncollected (${expired}) or were reopened after a missed pickup (${missed}), out of ${claims.length} claims (${rate(expired + missed, claims.length) ?? 0}%).` },
    { id: 'utilisation', label: 'Volunteer load factor', value: rate(sum(volunteerRows, (r) => r.items), sum(volunteerRows, (r) => r.capacity)), unit: '%', window: rangeText,
      calculation: `Items claimed ÷ carrying capacity offered on the ${claims.length} trips claimed in the range, by ${volunteerRows.length} volunteers.` },
  ];

  return {
    generatedAt: now, today, title: state.title ?? null, synthetic: state.mode === 'demo', filters,
    range: { from, to, days: days.length },
    options: {
      items: [...new Set([...view.stock, ...view.requests].map((entry) => entry.item))].sort(),
      shelters: [...new Set(view.requests.map((entry) => entry.name.trim()))].sort((a, b) => a.localeCompare(b)),
      localities: [...new Set([...view.stock, ...view.requests].map((entry) => entry.area.trim()))].sort((a, b) => a.localeCompare(b)),
    },
    notes: [
      ...(filters.shelter ? ['Donations are not linked to a shelter, so the shelter filter does not narrow them.'] : []),
      ...(undated.stock + undated.requests + undated.pickups ? [`Records created before WarmRoute kept dates are left out of the daily figures: ${undated.stock} stock entries, ${undated.requests} requests and ${undated.pickups} pickups.`] : []),
      'The drive keeps its most recent 180 pickups. Older released reservations are pruned first, so long histories can undercount expiries.',
    ],
    totals: { donated, delivered, requested, claims: claims.length, expired, missed, onTimeUnits, datedUnits },
    daily: series, metrics, shelters, priorities,
    timing: { pickup: timing(pickupMinutes), delivery: timing(deliveryMinutes) },
    volunteers: { rows: volunteerRows, active: volunteerRows.length, profiles: available.length,
      idle: available.filter((profile) => !busyActors.has(profile.actor)).map((profile) => profile.name) },
    shortages, runout, forecast,
  };
}

/** Seven-day demand forecast from requests created in the 28 days before today, scaled by a weather scenario. */
export function forecastDemand(requests, filters, today) {
  const start = addDays(today, -FORECAST_HISTORY_DAYS);
  const history = requests.filter((request) => request.createdAt && dayOf(request.createdAt) >= start && dayOf(request.createdAt) < today);
  const first = history.map((request) => dayOf(request.createdAt)).sort()[0];
  const historyDays = first ? spanDays(first, addDays(today, -1)) : 0;
  const perDay = new Map();
  for (const request of history) perDay.set(dayOf(request.createdAt), (perDay.get(dayOf(request.createdAt)) ?? 0) + request.quantity);
  const method = `Baseline = average items requested per day over the ${FORECAST_HISTORY_DAYS} days before today (or since the first request, if later), `
    + 'with a range of ± one standard deviation. Each day is multiplied by its weather scenario. Requests created today are not used because the day is incomplete. The item, shelter and locality filters apply; the date range does not, because a forecast always starts tomorrow.';
  const base = { method, historyDays, activeDays: perDay.size, window: `${first ?? start} to ${addDays(today, -1)} (IST)` };
  if (historyDays < MIN_HISTORY_DAYS || perDay.size < MIN_ACTIVE_DAYS) {
    return { ...base, status: 'insufficient',
      reason: `A forecast needs at least ${MIN_HISTORY_DAYS} days of request history with demand on ${MIN_ACTIVE_DAYS} or more days. This selection has ${historyDays} ${historyDays === 1 ? 'day' : 'days'} of history and demand on ${perDay.size}.` };
  }
  const values = Array.from({ length: historyDays }, (_, index) => perDay.get(addDays(today, index - historyDays)) ?? 0);
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  const spread = Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length);
  const weather = new Map(filters.weather.map((entry) => [entry.day, entry.minimum]));
  const days = Array.from({ length: FORECAST_DAYS }, (_, index) => {
    const day = addDays(today, index + 1);
    const minimum = weather.get(day);
    const scenario = filters.scenario === 'weather' ? (minimum === undefined ? 'typical' : scenarioFor(minimum)) : filters.scenario;
    const { multiplier } = SCENARIOS[scenario];
    return { day, scenario, multiplier, ...(minimum !== undefined && { minimum }),
      ...(filters.scenario === 'weather' && minimum === undefined && { assumed: true }),
      expected: Math.round(mean * multiplier), low: Math.round(Math.max(0, mean - spread) * multiplier), high: Math.round((mean + spread) * multiplier) };
  });
  return { ...base, status: 'estimate', baseline: round(mean), spread: round(spread), days,
    total: { expected: days.reduce((total, day) => total + day.expected, 0), low: days.reduce((total, day) => total + day.low, 0),
      high: days.reduce((total, day) => total + day.high, 0) } };
}
