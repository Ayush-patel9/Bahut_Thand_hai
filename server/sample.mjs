// A four-week synthetic drive for exploring analytics. Every record is generated from a fixed seed relative to the
// moment the drive is created, and the drive is titled and flagged as sample data: it must never be presented as
// field impact. It follows the same ledger rules as a real drive (no lot or request is ever over-committed).
const AREAS = { 'Civil Lines': [28.68, 77.22], Dwarka: [28.59, 77.05], 'Lajpat Nagar': [28.57, 77.24], Saket: [28.52, 77.21], North: [28.72, 77.17], East: [28.64, 77.3] };
const SHELTERS = [
  ['Yamuna Night Shelter', 'Civil Lines'], ['Dwarka Community Shelter', 'Dwarka'], ['Umeed Transit Home', 'Lajpat Nagar'],
  ['Seva Community Home', 'Saket'], ['Asha Night Shelter', 'Lajpat Nagar'], ['Rain Basera North', 'North'],
  ['Sahara Family Shelter', 'East'], ['Kashmere Gate Shelter', 'North'],
];
const POINTS = [['North Campus Drive', 'Civil Lines'], ['Community Drop-off', 'Lajpat Nagar'], ['Neighbourhood Winter Drive', 'Dwarka'],
  ['East Delhi Collection', 'East'], ['Saket Resident Welfare', 'Saket']];
const ITEMS = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
const VOLUNTEERS = ['Ananya', 'Kabir', 'Meera', 'Aarav', 'Ishaan', 'Zoya', 'Rohan', 'Tara'];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const SAMPLE_DAYS = 28;
export const SAMPLE_TITLE = 'Sample history · synthetic data';

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleWorkspace(now = new Date().toISOString(), seed = 20261219) {
  const rnd = random(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const between = (low, high) => low + Math.floor(rnd() * (high - low + 1));
  const end = Date.parse(now);
  // Midnight India time, SAMPLE_DAYS days ago: day d starts at start + d * DAY.
  const todayStart = Math.floor((end + 5.5 * HOUR) / DAY) * DAY - 5.5 * HOUR;
  const start = todayStart - SAMPLE_DAYS * DAY;
  const iso = (ms) => new Date(Math.min(ms, end - 60_000)).toISOString();
  const sized = (entry) => entry.item === 'Jackets' ? { ...entry, size: 'Adult M' } : entry;

  const stock = [];
  const requests = [];
  const pickups = [];
  const activity = [];
  // Opening stock on day 0, then donations on most days. Sweaters are kept scarce so a shortage shows.
  POINTS.forEach(([name, area], index) => {
    stock.push(sized({ id: `hs-${stock.length + 1}`, name, area, item: ITEMS[index % 4], quantity: index % 4 === 2 ? 30 : 90,
      inspected: true, mapPoint: AREAS[area], createdAt: iso(start + (9 + index) * HOUR) }));
  });
  for (let day = 1; day <= SAMPLE_DAYS; day++) {
    if (rnd() < 0.65) {
      const [name, area] = pick(POINTS);
      const item = rnd() < 0.15 ? 'Sweaters' : pick(['Blankets', 'Blankets', 'Jackets', 'Winter kits']);
      stock.push(sized({ id: `hs-${stock.length + 1}`, name, area, item, quantity: between(20, 70), inspected: true, mapPoint: AREAS[area],
        createdAt: iso(start + day * DAY + between(8, 19) * HOUR) }));
    }
  }
  for (const lot of stock) lot.loggedQuantity = lot.quantity;

  // Requests: demand rises through a cold spell in the final ten days.
  for (let day = 0; day <= SAMPLE_DAYS; day++) {
    const cold = day >= SAMPLE_DAYS - 10 ? 1.45 : 1;
    const count = rnd() < 0.4 ? 2 : rnd() < 0.9 ? 1 : 0;
    for (let n = 0; n < count; n++) {
      const [name, area] = pick(SHELTERS);
      const item = pick(['Blankets', 'Blankets', 'Jackets', 'Sweaters', 'Winter kits']);
      const created = start + day * DAY + between(8, 18) * HOUR + between(0, 59) * 60_000;
      if (created >= end - 30 * 60_000) continue;
      const priority = rnd() < 0.25 ? 'Urgent' : rnd() < 0.5 ? 'High' : 'Normal';
      requests.push(sized({ id: `hr-${requests.length + 1}`, name, area, item, quantity: Math.round(between(8, 28) * cold), priority,
        createdAt: iso(created), verifiedAt: iso(created), mapPoint: AREAS[area],
        ...(rnd() < 0.8 && { neededBy: iso(created + between(2, 18) * HOUR) }) }));
    }
  }

  const left = new Map(stock.map((lot) => [lot.id, lot.quantity]));
  const used = new Map();
  let receipt = 0;
  for (const request of requests) {
    const created = Date.parse(request.createdAt);
    const age = (end - created) / HOUR;
    // Older requests are mostly served; urgent ones more completely. Today's requests may still be open.
    const share = age < 6 ? 0 : age < 30 ? { Urgent: 0.85, High: 0.6, Normal: 0.4 }[request.priority] : { Urgent: 0.97, High: 0.88, Normal: 0.72 }[request.priority];
    let wanted = Math.round(request.quantity * Math.min(1, share + (rnd() - 0.5) * 0.2));
    let leg = 0;
    while (wanted > 0 && leg < 3) {
      leg += 1;
      const claimed = created + (request.priority === 'Urgent' ? between(20, 120) : between(40, 420)) * 60_000 + leg * 25 * 60_000;
      if (claimed >= end - 10 * 60_000) break;
      const lot = stock.find((entry) => entry.item === request.item && left.get(entry.id) > 0 && Date.parse(entry.createdAt) <= claimed);
      if (!lot) break;
      const volunteer = pick(VOLUNTEERS);
      const capacity = pick([15, 20, 25, 30, 40]);
      const amount = Math.min(wanted, left.get(lot.id), capacity);
      // About one reservation in eight expires uncollected before someone else takes it.
      if (rnd() < 0.12) {
        pickups.push({ id: `hp-${pickups.length + 1}`, stockId: lot.id, requestId: request.id, quantity: amount, volunteer, capacity,
          status: 'released', claimedAt: iso(claimed), pickupBy: iso(claimed + 45 * 60_000), eta: iso(claimed + 80 * 60_000),
          updatedAt: iso(claimed + 45 * 60_000), expiredAt: iso(claimed + 45 * 60_000) });
        continue;
      }
      const collected = claimed + between(15, 95) * 60_000;
      const delivered = collected + (lot.area === request.area ? between(12, 30) : between(28, 70)) * 60_000;
      const done = delivered < end - 5 * 60_000;
      const short = done && rnd() < 0.08 ? between(1, Math.max(1, Math.floor(amount / 4))) : 0;
      receipt += 1;
      pickups.push({ id: `hp-${pickups.length + 1}`, stockId: lot.id, requestId: request.id, quantity: amount, volunteer, capacity,
        status: done ? 'delivered' : 'in_transit', claimedAt: iso(claimed), collectedAt: iso(collected), pickupBy: iso(claimed + 60 * 60_000),
        eta: iso(delivered), updatedAt: iso(done ? delivered : collected),
        ...(done && { received: amount - short, receipt: { id: `hrc-${receipt}`, condition: 'Usable', at: iso(delivered), deadline: request.neededBy ?? null,
          accepted: amount - short, rejected: short, verified: true } }) });
      if (short) pickups.at(-1).returned = short;
      left.set(lot.id, left.get(lot.id) - amount + short);
      used.set(request.id, (used.get(request.id) ?? 0) + amount - short);
      wanted -= amount - short;
      if (done) activity.push({ id: `ha-${activity.length + 1}`, kind: 'deliver', at: iso(delivered),
        message: `${volunteer} recorded ${amount - short} of ${amount} ${request.item.toLowerCase()} received by ${request.name}.` });
    }
  }
  // Older pickups are deleted before newer ones, so keep the drive inside its 180-pickup limit by trimming expiries.
  for (let index = pickups.findIndex((p) => p.status === 'released'); pickups.length > 170 && index >= 0; index = pickups.findIndex((p) => p.status === 'released')) {
    pickups.splice(index, 1);
  }
  activity.sort((a, b) => b.at.localeCompare(a.at));
  return {
    mode: 'demo', sample: true, title: SAMPLE_TITLE, version: 1, updatedAt: now,
    stock: stock.reverse(), requests: requests.reverse(), pickups: pickups.reverse(), incidents: [],
    activity: activity.slice(0, 60), applied: [],
  };
}
