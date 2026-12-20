import { directoryCommand, liveLoad } from './directory.mjs';
import { sampleWorkspace } from './sample.mjs';
import { openWorkspace, storyWorkspace } from './story.mjs';
import { ITEMS, SIZES, catalogView, itemsOf, sizedOf, sizesOf } from './catalog.mjs';
import { archiveCommand, catalogCommand, importCommand, importPlan, MAX_ACTIVE_INCIDENTS, MAX_ACTIVE_RECORDS, MAX_TOTAL_INCIDENTS, MAX_TOTAL_RECORDS } from './records.mjs';
export { ITEMS, SIZES };
export const PRIORITIES = ['Urgent', 'High', 'Normal'];

const MAX_ACTIVITY = 60;
const MAX_APPLIED = 240;

export class DomainError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Coarse public area centers for the fictional Delhi drive, never actual shelters.
const exampleAreas = {
  'Civil Lines':[28.68,77.22], Dwarka:[28.59,77.05],
  'Lajpat Nagar':[28.57,77.24], Saket:[28.52,77.21],
  North:[28.72,77.17], East:[28.64,77.30],
};

function setMapPoint(entry, point) {
  if (point === undefined) return;
  if (point === null) {
    delete entry.mapPoint;
    return;
  }
  if (!Array.isArray(point) || point.length!==2 || !point.every(Number.isFinite) ||
      Math.abs(point[0])>85 || Math.abs(point[1])>180) {
    throw new DomainError('Enter a latitude from −85 to 85 and a longitude from −180 to 180.');
  }
  entry.mapPoint=point.map(n=>Number(n.toFixed(2)));
}

export function initialWorkspace(mode, now = new Date().toISOString()) {
  const at = (minutes) => new Date(Date.parse(now) - minutes * 60_000).toISOString();
  const workspace = {
    mode, version: 1, updatedAt: now,
    stock: [], requests: [], pickups: [], incidents: [], activity: [], applied: [],
  };
  if (mode === 'empty') return workspace;
  if (mode === 'history') return sampleWorkspace(now);
  if (mode === 'story') return storyWorkspace(now);
  if (mode === 'own') return openWorkspace(now);

  if (mode === 'replay') {
    workspace.mode = 'demo';
    for (const [area,quantity] of [['North',40],['East',20]]) {
      const item='Blankets';
      workspace.stock.push({id:'lot-'+area,name:'Depot '+area,area,quantity,item,inspected:true,mapPoint:exampleAreas[area]});
      workspace.requests.push({id:'need-'+area,name:'Shelter '+area,area,quantity,item,mapPoint:exampleAreas[area],
        priority:'Urgent',verifiedAt:now,createdAt:now,neededBy:at(-180)});
    }
    return workspace;
  }
  workspace.stock = [
    { id: 's1', name: 'North Campus Drive', area: 'Civil Lines', item: 'Blankets', quantity: 84 },
    { id: 's2', name: 'Community Drop-off', area: 'Lajpat Nagar', item: 'Jackets', quantity: 44 },
    { id: 's3', name: 'Neighbourhood Winter Drive', area: 'Dwarka', item: 'Blankets', quantity: 36 },
    { id: 's4', name: 'Community Drop-off', area: 'Lajpat Nagar', item: 'Sweaters', quantity: 24 },
    { id: 's5', name: 'North Campus Drive', area: 'Civil Lines', item: 'Winter kits', quantity: 18 },
  ];
  workspace.requests = [
    { id: 'n1', name: 'Yamuna Night Shelter', area: 'Civil Lines', item: 'Blankets', quantity: 60, priority: 'Urgent', createdAt: at(140) },
    { id: 'n2', name: 'Umeed Transit Home', area: 'Lajpat Nagar', item: 'Jackets', quantity: 35, priority: 'High', createdAt: at(125), neededBy: at(-120) },
    { id: 'n3', name: 'Dwarka Community Shelter', area: 'Dwarka', item: 'Blankets', quantity: 40, priority: 'High', createdAt: at(100) },
    { id: 'n4', name: 'Seva Community Home', area: 'Saket', item: 'Sweaters', quantity: 28, priority: 'Normal', createdAt: at(80), neededBy: at(-180) },
    { id: 'n5', name: 'Asha Night Shelter', area: 'Lajpat Nagar', item: 'Sweaters', quantity: 20, priority: 'Normal', createdAt: at(65), neededBy: at(-180) },
  ];
  workspace.pickups = [
    { id: 'p1', stockId: 's1', requestId: 'n1', quantity: 24, volunteer: 'Ananya', status: 'delivered', updatedAt: at(56), claimedAt: at(118), collectedAt: at(84) },
    { id: 'p2', stockId: 's2', requestId: 'n2', quantity: 12, volunteer: 'Kabir', status: 'delivered', updatedAt: at(46), claimedAt: at(104), collectedAt: at(71) },
    { id: 'p3', stockId: 's3', requestId: 'n3', quantity: 12, volunteer: 'Meera', status: 'in_transit', updatedAt: at(24), claimedAt: at(52), collectedAt: at(24) },
    { id: 'p4', stockId: 's2', requestId: 'n2', quantity: 8, volunteer: 'Aarav', status: 'claimed', updatedAt: at(12), claimedAt: at(12), pickupBy: at(5) },
  ];
  workspace.activity = [
    { id: 'a1', kind: 'claim', message: 'Aarav claimed 8 jackets for Umeed Transit Home.', at: at(12) },
    { id: 'a2', kind: 'collect', message: 'Meera collected 12 blankets for Dwarka Community Shelter.', at: at(24) },
    { id: 'a3', kind: 'deliver', message: 'Kabir delivered 12 jackets to Umeed Transit Home.', at: at(46) },
    { id: 'a4', kind: 'deliver', message: 'Ananya delivered 24 blankets to Yamuna Night Shelter.', at: at(56) },
  ];
  for (const r of workspace.requests) {
    r.mapPoint = exampleAreas[r.area];
    r.verifiedAt = now;
    if (r.item === 'Jackets') r.size = 'Adult M';
  }
  workspace.stock.forEach((row, index) => {
    row.createdAt = at(170 - index * 6);
    row.loggedQuantity = row.quantity;
  });
  for (const row of workspace.stock) {
    row.mapPoint = exampleAreas[row.area];
    row.inspected = true;
    if (row.item === 'Jackets') row.size='Adult M';
  }
  return workspace;
}

function counts(workspace) {
  // Missing at pickup stays charged to the lot until a physical recount.
  const stockUsed = new Map(workspace.stock.map(lot => [lot.id, lot.notFound ?? 0]));
  const requestUsed = new Map();
  const delivered = new Map();
  for (const pickup of workspace.pickups) {
    if (pickup.status === 'released') continue;
    stockUsed.set(pickup.stockId, (stockUsed.get(pickup.stockId) ?? 0) + pickup.quantity - (pickup.returned ?? 0));
    if (['return_due','returned_to_source'].includes(pickup.status)) continue;
    const covered = pickup.status === 'delivered' ? pickup.received ?? pickup.quantity : pickup.quantity;
    requestUsed.set(pickup.requestId, (requestUsed.get(pickup.requestId) ?? 0) + covered);
    if (pickup.status === 'delivered') {
      delivered.set(pickup.requestId, (delivered.get(pickup.requestId) ?? 0) + covered);
    }
  }
  return { stockUsed, requestUsed, delivered };
}

export const INCIDENT_KINDS = ['lost', 'damaged', 'rejected', 'missing'];
export const CONDITIONS = ['Usable', 'Damaged', 'Wrong size', 'Other'];
const MAX_RECEIPT_CHANGES = 12;
// A report moves reported → investigating → resolved, so its trail never exceeds three events. The cap enforces that bound.
const MAX_INCIDENT_EVENTS = 3;

// Units of a recorded delivery or return leg that are not yet received, physically returned
// or written off. Open incident reports claim a share of these units but never create new ones.
export function unaccountedOf(pickup) {
  const settled = (pickup.returned ?? 0) + (pickup.writtenOff ?? 0);
  if (pickup.status === 'return_due') return Math.max(0, pickup.quantity - settled);
  if (pickup.status === 'delivered') return Math.max(0, pickup.quantity - (pickup.received ?? pickup.quantity) - settled);
  return 0;
}

function disputedUnits(workspace) {
  const units = new Map();
  for (const incident of workspace.incidents ?? []) {
    if (incident.status !== 'resolved') units.set(incident.pickupId, (units.get(incident.pickupId) ?? 0) + incident.quantity);
  }
  return units;
}

const openUnits = (workspace, pickupId, exceptId) => (workspace.incidents ?? [])
  .filter((incident) => incident.pickupId === pickupId && incident.status !== 'resolved' && incident.id !== exceptId)
  .reduce((sum, incident) => sum + incident.quantity, 0);

export const receiptCondition = (pickup) =>
  pickup.receiptHistory?.at(-1)?.after.condition ?? pickup.receipt?.condition ?? 'Usable';

// Stock and demand around one pickup, recomputed from the ledger so every resolution can show its effect.
function position(workspace, stockId, requestId) {
  const { stockUsed, requestUsed } = counts(workspace);
  const stock = workspace.stock.find((entry) => entry.id === stockId);
  const request = workspace.requests.find((entry) => entry.id === requestId);
  return {
    stock: { id: stock.id, name: stock.name, available: stock.quantity - (stockUsed.get(stock.id) ?? 0) },
    request: { id: request.id, name: request.name, remaining: Math.max(0, request.quantity - (requestUsed.get(request.id) ?? 0)) },
  };
}

function missedPickup(pickup, now) {
  return pickup.status === 'claimed' && Boolean(pickup.pickupBy && pickup.pickupBy <= now);
}

function shares(requests, supply, totalNeeded) {
  if (supply >= totalNeeded) return requests.map((request) => request.remaining);
  if (requests.length === 1) return [supply];

  // Give the next item to the request with the lowest resulting coverage.
  // Counting previous claims and deliveries keeps a suggested split stable as it is claimed.
  const covered = requests.map((request) => request.quantity - request.remaining);
  for (let item = 0; item < supply; item += 1) {
    let next = -1;
    for (let index = 0; index < requests.length; index += 1) {
      if (covered[index] === requests[index].quantity) continue;
      if (next < 0 || (covered[index] + 1) * requests[next].quantity < (covered[next] + 1) * requests[index].quantity) {
        next = index;
      }
    }
    covered[next] += 1;
  }
  return requests.map((request, index) => covered[index] - (request.quantity - request.remaining));
}

const compatible = (a,b) => a.item === b.item && (a.size || '') === (b.size || '');
const etaAt = (start, minutes) => new Date(Date.parse(start) + minutes * 60000).toISOString();
export function travelMinutes(a,b) {
  // Synthetic local / cross-area travel matrix for the hackathon.
  return a.area.toLowerCase() === b.area.toLowerCase() ? 15 : 35;
}
function fresh(row, now) {
  return !row.verifiedAt || etaAt(row.verifiedAt, 24*60) > now;
}

function planMatches(stock, requests, now) {
  const groups = new Map();
  const matchesByRequest = new Map();
  for (const request of requests) {
    if (!request.remaining || request.stale) continue;
    const key = JSON.stringify([request.priority, request.neededBy ?? null, request.item, request.size || null,
      // With fewer than 35 minutes left, areas cannot share stock.
      request.neededBy && etaAt(now,35)>request.neededBy ? request.area.toLowerCase() : null]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(request);
    matchesByRequest.set(request.id, []);
  }
  const unallocated = new Map(stock.map((entry) => [entry.id, entry.available]));
  for (let group of groups.values()) {
    const sources = stock.filter((entry) => compatible(entry,group[0]) && entry.inspected !== false && unallocated.get(entry.id) > 0);

    // Remove impossible routes before fair allocation, including short local deadlines.
    const eligible = (s,r) => !r.neededBy || etaAt(now,travelMinutes(s,r)) <= r.neededBy;
    group = group.filter(r => sources.some(s => eligible(s,r)));
    const supply = sources.reduce((sum,s) => sum + (group.some(r=>eligible(s,r)) ? unallocated.get(s.id) : 0),0);
    const needed = group.reduce((sum, request) => sum + request.remaining, 0);
    const allotments = shares(group, supply, needed);
    group.forEach((request, index) => {
      request.planned = allotments[index];
      request.sharedShortage = group.length > 1 && supply < needed && supply > 0;
    });

    // Give each shelter its nearby stock before using another shelter's area.
    for (const local of [true, false]) {
      group.forEach((request, index) => {
        if (!allotments[index]) return;
        const candidates = sources.filter((entry) =>
          eligible(entry,request) && unallocated.get(entry.id) > 0 && (entry.area.toLowerCase() === request.area.toLowerCase()) === local)
          .sort((a, b) => unallocated.get(b.id) - unallocated.get(a.id) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        for (const entry of candidates) {
          const quantity = Math.min(allotments[index], unallocated.get(entry.id));
          matchesByRequest.get(request.id).push({ stockId: entry.id, requestId: request.id, quantity, sameArea: local });
          unallocated.set(entry.id, unallocated.get(entry.id) - quantity);
          allotments[index] -= quantity;
          if (!allotments[index]) break;
        }
      });
    }
  }
  return [...matchesByRequest.values()].flat();
}

export function workspaceView(workspace, storage, now = new Date().toISOString()) {
  const { stockUsed, requestUsed, delivered } = counts(workspace);
  const disputed = disputedUnits(workspace);
  const pickups = workspace.pickups.map((entry) => ({
    ...entry, missed: missedPickup(entry, now),
    unaccounted: unaccountedOf(entry), disputed: disputed.get(entry.id) ?? 0,
    receiptRevision: entry.receiptHistory?.length ?? 0,
    ...(entry.status === 'delivered' && { receiptCondition: receiptCondition(entry) }),
  }));
  const missing = new Map();
  const writtenOff = new Map();
  for (const pickup of pickups) {
    missing.set(pickup.stockId, (missing.get(pickup.stockId) ?? 0) + pickup.unaccounted);
    writtenOff.set(pickup.stockId, (writtenOff.get(pickup.stockId) ?? 0) + (pickup.writtenOff ?? 0));
  }
  const pickupsByRequest = new Map();
  for (const pickup of pickups) {
    if (!pickupsByRequest.has(pickup.requestId)) pickupsByRequest.set(pickup.requestId, []);
    pickupsByRequest.get(pickup.requestId).push(pickup);
  }
  // Archived entries stay in the view so old pickups and receipts can still name them, but they offer and need nothing.
  const stock = workspace.stock.map((entry) => ({ ...entry, available: entry.archivedAt ? 0 : entry.quantity - (stockUsed.get(entry.id) ?? 0),
    archived: Boolean(entry.archivedAt), unaccounted: missing.get(entry.id) ?? 0, writtenOff: writtenOff.get(entry.id) ?? 0 }));
  const deadlineOrder = (request) => request.neededBy ? Number(request.neededBy <= now) : 2;
  const requests = workspace.requests.map((entry) => {
    const fulfilled = delivered.get(entry.id) ?? 0;
    const committed = requestUsed.get(entry.id) ?? 0;
    const deliveries = pickupsByRequest.get(entry.id) ?? [];
    const stale = !fresh(entry,now);
    const outstanding = Math.max(0,entry.quantity-fulfilled);
    let surplus = Math.max(0,committed-fulfilled-outstanding);
    const excess = surplus;
    let inbound = 0;
    for (const p of deliveries) {
      if (p.status === 'in_transit') {
        p.surplus = Math.min(p.quantity,surplus);
        surplus -= p.surplus;
      }
      if (['claimed','in_transit'].includes(p.status) && !p.missed && p.eta && p.eta >= now &&
          (!entry.neededBy || p.eta <= entry.neededBy)) inbound += p.quantity - (p.surplus || 0);
    }
    const deliveredOnTime = entry.neededBy ? deliveries.reduce((sum, pickup) =>
      sum + (pickup.status === 'delivered' && (pickup.receipt ? pickup.receipt.deadline && pickup.updatedAt <= pickup.receipt.deadline : pickup.updatedAt <= entry.neededBy) ? (pickup.received ?? pickup.quantity) : 0), 0) : null;
    const needsVolunteer = deliveries.reduce((sum, pickup) =>
      sum + (pickup.missed || pickup.status === 'open' ? pickup.quantity : 0), 0);
    return {
      ...entry, archived: Boolean(entry.archivedAt), delivered: fulfilled, reserved: committed - fulfilled,
      remaining: entry.archivedAt ? 0 : Math.max(0,entry.quantity - committed),
      stale, outstanding: entry.archivedAt ? 0 : outstanding, excess, inbound, gap: entry.archivedAt || stale || !entry.neededBy ? null : Math.max(0,outstanding-inbound),
      deliveredOnTime, needsVolunteer, overdue: Boolean(entry.neededBy && entry.neededBy <= now && fulfilled < entry.quantity),
      planned: 0, sharedShortage: false,
    };
  }).sort((a, b) => {
    return PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority)
      || deadlineOrder(a) - deadlineOrder(b)
      || (a.neededBy ?? '').localeCompare(b.neededBy ?? '')
      || a.createdAt.localeCompare(b.createdAt)
      || a.id.localeCompare(b.id);
  });
  const matches = planMatches(stock, requests, now);

  return {
    mode: workspace.mode, variant: workspace.variant ?? null, version: workspace.version, updatedAt: workspace.updatedAt, storage,
    checkedAt: now, pledges:workspace.pledges??[], stock, requests, matches, pickups, incidents: workspace.incidents ?? [],
    activity: workspace.activity, title: workspace.title ?? null, catalog: catalogView(workspace),
    imports: workspace.imports ?? [],
    limits: { active: MAX_ACTIVE_RECORDS, total: MAX_TOTAL_RECORDS },
  };
}

function cleanText(value, label, max = 80) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new DomainError(`${label} must be between 1 and ${max} characters.`);
  }
  return value.trim();
}

function reasonText(value, label) {
  const text = cleanText(value, label, 160);
  if (text.length < 3) throw new DomainError(`${label} must be between 3 and 160 characters.`);
  return text;
}

function choice(value, options, label) {
  if (!options.includes(value)) throw new DomainError(`${label} is invalid.`);
  return value;
}

function quantity(value, minimum = 1) {
  if (!Number.isInteger(value) || value < minimum || value > 999) {
    throw new DomainError(`Enter a whole quantity between ${minimum} and 999.`);
  }
  return value;
}

function readTime(value, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new DomainError(`Enter a valid date and time for ${label}.`);
  }
  return value;
}

function pickupTime(value, neededBy, now, required) {
  const pickupBy = readTime(value, 'pickup');
  if (!pickupBy && required) throw new DomainError('Choose when the items must be picked up.');
  if (pickupBy && pickupBy <= now) throw new DomainError('Choose a pickup time in the future.');
  if (pickupBy && neededBy && neededBy > now && pickupBy >= neededBy) {
    throw new DomainError('Choose a pickup time before the shelter needs the items.');
  }
  return pickupBy;
}

function findRow(rows, id, label) {
  const row = rows.find((entry) => entry.id === id);
  if (!row) throw new DomainError(`${label} could not be found.`, 404);
  return row;
}

const transitions = {
  collect: { from: 'claimed', to: 'in_transit', verb: 'collected', prep: 'for' },
  release: { from: 'claimed', to: 'released', verb: 'released', prep: 'for' },
};

export function applyCommand(workspace, command, now, extraIds = []) {
  if (workspace.applied.includes(command.id)) return workspace;
  if (workspace.pickups.some(p => p.revision && p.revision.previousId === command.targetId)) {
    throw new DomainError('This delivery was changed. Refresh and use the new legs.',409);
  }
  checkId(workspace,command.id);
  const next = structuredClone(workspace);
  const metrics = counts(next);
  let message;

  switch (command.type) {
    case 'pledge': {
      const lot=findRow(next.stock,command.stockId,'Receiving lot');
      if(lot.archivedAt)throw new DomainError('That collection point is archived. Restore it first.',409);
      const amount=quantity(command.quantity);
      next.pledges??=[];
      next.pledges.push({id:command.id,stockId:lot.id,quantity:amount,status:'pending',at:now});
      message='Pledged '+amount+' '+lot.item+' at '+lot.name+'. Awaiting inspection.';
      break;
    }
    case 'cancel-pledge':
    case 'receive-pledge': {
      const pledge=findRow(next.pledges||[],command.targetId,'Pledge');
      if(pledge.status!=='pending')throw new DomainError('Pledge already resolved.',409);
      const lot=findRow(next.stock,pledge.stockId,'Receiving lot');
      if(command.type==='receive-pledge'){
        if(command.inspected!==true)throw new DomainError('Inspect before accepting.');
        const count=quantity(command.quantity);
        if(count>pledge.quantity || lot.quantity+count>999)throw new DomainError('Check accepted quantity and lot capacity.');
        lot.quantity+=count;
        pledge.accepted=count;
        pledge.status='received';
        pledge.receivedAt=now;
        message=lot.name+' inspected and accepted '+count+' of '+pledge.quantity+' '+lot.item+'.';
      }else{
        pledge.status='cancelled';
        message='Cancelled pending pledge at '+lot.name+'.';
      }
      break;
    }
    case 'invite': {
      if (command.role !== 'coordinator' || !command.hash) throw new DomainError('Coordinator only.',403);
      const role = choice(command.inviteRole,['volunteer','shelter'],'Role');
      const scope = role === 'shelter' ? findRow(next.requests,command.scope,'Shelter request').id : null;
      next.access.push({actor:command.id,role,scope,hash:command.hash});
      message = 'Created a private '+role+' invitation.';
      break;
    }
    case 'add-shelter':
    case 'edit-shelter':
    case 'set-shelter-active':
    case 'add-volunteer':
    case 'edit-volunteer':
    case 'set-volunteer-active':
    case 'reissue-invite':
    case 'reassign':
      message = directoryCommand(next, command, now, { DomainError, cleanText, choice, quantity, findRow, setMapPoint, readTime });
      break;
    case 'import-records':
      message = importCommand(next, command, now, { DomainError, cleanText, PRIORITIES, readTime });
      break;
    case 'archive-record':
    case 'restore-record':
      message = archiveCommand(next, command, now, { DomainError, cleanText, findRow, unaccountedOf });
      break;
    case 'set-catalog':
    case 'rename-workspace':
      message = catalogCommand(next, command, now, { DomainError, cleanText });
      break;
    case 'revise-run': {
      const {actor,role,...revision} = command;
      // Demo drives apply a change at once. Private drives and the guided story wait for the driver's yes.
      if (!next.access && next.variant !== 'story') message = reviseRun(next, revision, now, extraIds);
      else {
        const p = findRow(next.pickups,command.targetId,'Pickup');
        if (command.sourceTotal !== findRow(next.requests,p.requestId,'Request').quantity)
          throw new DomainError('Save the shelter’s updated total first.',409);
        const trial = structuredClone(next);
        const preview = reviseRun(trial,revision,now,extraIds);
        // Destinations of the proposed legs let coordinators estimate the revised route before the driver decides.
        const legs = trial.pickups.filter(row => row.revision?.changeId === command.id)
          .map(row => ({ requestId: row.requestId, stockId: row.stockId, leg: row.revision.leg, quantity: row.quantity }));
        p.proposal = { ...revision, planVersion:next.version+1, preview, legs, basis: planBasis(next, p) };
        message = 'Awaiting driver approval. ' + preview;
      }
      break;
    }
    case 'accept-plan':
    case 'decline-plan': {
      const p = findRow(next.pickups,command.targetId,'Pickup');
      if (!p.proposal || p.proposal.id !== command.proposalId) throw new DomainError('Proposal changed.',409);
      const {preview,legs,basis,...revision} = p.proposal;
      delete p.proposal;
      if (command.type === 'decline-plan') message = 'Proposal withdrawn. Items remain with the driver.';
      else if (revision.planVersion === next.version || !basis) message = reviseRun(next,{...revision,id:command.id},now,extraIds);
      else {
        // Something else changed in the drive after the proposal (a jacket claim, an expiry). The yes still stands if
        // the run and every shelter's need for this item are as they were, and the change gives exactly the legs the
        // driver was shown. Otherwise the coordinator proposes again.
        if (basis !== planBasis(next, p)) throw new DomainError('Plan changed. Refresh and review this delivery again.',409);
        const fresh = {...revision,id:command.id,planVersion:next.version};
        const trial = structuredClone(next);
        reviseRun(trial,fresh,now,extraIds);
        const again = trial.pickups.filter(row => row.revision?.changeId === command.id)
          .map(row => ({ requestId: row.requestId, stockId: row.stockId, leg: row.revision.leg, quantity: row.quantity }));
        if (orderedJSON(again) !== orderedJSON(legs)) throw new DomainError('Plan changed. Refresh and review this delivery again.',409);
        message = reviseRun(next,fresh,now,extraIds);
      }
      break;
    }
    case 'expire': {
      const p = findRow(next.pickups,command.targetId,'Pickup');
      if (p.status !== 'claimed' || !p.expiresAt || p.expiresAt > now) throw new DomainError('Lease changed.',409);
      p.status='released';
      p.updatedAt=now;
      p.expiredAt=now;
      message='Uncollected reservation expired. Released '+p.quantity+' items.';
      break;
    }
    case 'add-stock':
    case 'add-request': {
      const isStock = command.type === 'add-stock';
      const list = isStock ? next.stock : next.requests;
      if (list.filter(row => !row.archivedAt).length >= MAX_ACTIVE_RECORDS) throw new DomainError(`This workspace holds up to ${MAX_ACTIVE_RECORDS} active entries of each kind. Archive finished ones first.`, 409);
      if (list.length >= MAX_TOTAL_RECORDS) throw new DomainError(`This workspace keeps at most ${MAX_TOTAL_RECORDS} entries of each kind, archived ones included.`, 409);
      const entry = {
        id: command.id, name: cleanText(command.name, isStock ? 'Collection point' : 'Shelter'),
        area: cleanText(command.area, 'Locality', 60), item: choice(command.item, itemsOf(next), 'Item'),
        quantity: quantity(command.quantity),
      };
      if (sizedOf(next).includes(entry.item)) entry.size = choice(command.size, sizesOf(next), `${entry.item} size`);
      if (isStock) {
        entry.inspected = command.inspected !== false;
        setMapPoint(entry,command.mapPoint);
        // Analytics count a donation on the day it was logged, at the quantity logged then.
        entry.createdAt = now;
        entry.loggedQuantity = entry.quantity;
      }
      if (!isStock) {
        setMapPoint(entry,command.mapPoint);
        entry.verifiedAt = now;
        entry.priority = choice(command.priority, PRIORITIES, 'Priority');
        entry.createdAt = now;
        entry.neededBy = readTime(command.neededBy, 'delivery');
        if (command.shelterId !== undefined && command.shelterId !== null) {
          const shelter = (next.shelters ?? []).find(s => s.id === command.shelterId);
          if (!shelter) throw new DomainError('Shelter could not be found in the directory.', 404);
          if (!shelter.active) throw new DomainError('This shelter is deactivated. Reactivate it before adding requests.', 409);
          entry.shelterId = shelter.id;
        }
      }
      list.unshift(entry);
      message = isStock
        ? `${entry.name} logged ${entry.quantity} ${entry.item.toLowerCase()}.`
        : `${entry.name} requested ${entry.quantity} ${entry.item.toLowerCase()}.`;
      break;
    }
    case 'edit-stock':
    case 'edit-request': {
      const isStock = command.type === 'edit-stock';
      const entry = findRow(isStock ? next.stock : next.requests, command.targetId, 'The entry');
      if (entry.archivedAt) throw new DomainError('This entry is archived. Restore it before editing.', 409);
      const revised = !isStock && next.pickups.some(p => p.revision &&
        (p.requestId === entry.id || p.revision.fromRequestId === entry.id));
      if ((revised || command.planVersion !== undefined) && command.planVersion !== workspace.version) {
        throw new DomainError('This edit is out of date. Refresh and reopen the edit form.', 409);
      }
      const used = (isStock ? metrics.stockUsed : metrics.requestUsed).get(entry.id) ?? 0;
      const amount = quantity(command.quantity, 0);
      if (isStock) {
        if (amount < used) throw new DomainError('Stock is committed or delivered.',409);
        if (Object.hasOwn(command, 'found')) {
          const found = quantity(command.found, 0);
          if (found > (entry.notFound ?? 0)) throw new DomainError(`Enter a number from 0 to ${entry.notFound ?? 0}.`);
          if (found && amount !== entry.quantity) throw new DomainError('Record items found separately from changes to the total.');
          if (found) entry.notFound -= found;
        }
        if (command.inspected === true) entry.inspected = true;
        setMapPoint(entry,command.mapPoint);
      } else {
        if (amount < used && command.planVersion !== workspace.version)
          throw new DomainError('Review the current commitments before reducing demand.',409);
        let trim = used - amount;
        for (const p of next.pickups) {
          if (trim <= 0) break;
          if (p.requestId !== entry.id || !['claimed','open'].includes(p.status)) continue;
          const cut = Math.min(p.quantity,trim);
          if (cut === p.quantity) p.status = 'released';
          else p.quantity -= cut;
          p.updatedAt = now;
          trim -= cut;
        }
        setMapPoint(entry,command.mapPoint);
        entry.verifiedAt = now;
      }
      entry.quantity = amount;
      if (!isStock) {
        entry.priority = choice(command.priority, PRIORITIES, 'Priority');
        if (Object.hasOwn(command, 'neededBy')) entry.neededBy = readTime(command.neededBy, 'delivery');
      }
      message = `${entry.name} updated ${entry.item.toLowerCase()} to ${amount} total.`;
      break;
    }
    case 'claim':
    case 'claim-reopened': {
      const replacing = command.type === 'claim-reopened';
      const previous = replacing ? findRow(next.pickups, command.targetId, 'Pickup') : null;
      if (previous && previous.status !== 'open') throw new DomainError('This pickup is no longer open. Check its current status.', 409);
      if (command.planVersion !== undefined && command.planVersion !== workspace.version) {
        throw new DomainError('The delivery plan changed. Choose a pickup from the updated plan.', 409);
      }
      const source = findRow(next.stock, previous?.stockId ?? command.stockId, 'Collection point stock');
      const request = findRow(next.requests, previous?.requestId ?? command.requestId, 'Shelter request');
      if (source.archivedAt || request.archivedAt) throw new DomainError('That stock or request is archived, so it is not in the delivery plan.', 409);
      const volunteer = cleanText(command.volunteer, 'Volunteer name', 48);
      const pickupBy = pickupTime(command.pickupBy, request.neededBy, now, replacing || Boolean(request.neededBy));
      const amount = previous?.quantity ?? quantity(command.quantity);
      const capacity = quantity(command.capacity ?? amount);
      if (next.access && liveLoad(next, command.actor).length) {
        throw new DomainError('Finish or return your current load before claiming another.',409);
      }
      if (amount > capacity) throw new DomainError('This load exceeds carrying capacity.');
      if (next.access) {
        // A volunteer's directory profile limits what they can take on.
        const profile = (next.volunteers ?? []).find(v => v.actor === command.actor);
        if (profile?.availability === 'unavailable') throw new DomainError('Your profile says you are unavailable. Mark yourself available to claim a pickup.', 409);
        if (profile && amount > profile.capacity) throw new DomainError(`This load is bigger than the ${profile.capacity} items in your profile.`, 409);
      }
      if (!fresh(request,now)) throw new DomainError('Reconfirm the shelter request first.',409);
      const minutes = travelMinutes(source,request);
      const eta = etaAt(pickupBy || now, minutes);
      if (request.neededBy && eta > request.neededBy) throw new DomainError('Estimated arrival misses the deadline. Choose an earlier pickup.');
      if (previous) {
        previous.status = 'released';
        previous.updatedAt = now;
      } else {
        if (source.item !== request.item) throw new DomainError('The pickup item must match the shelter request.');
        const { matches } = workspaceView(next, undefined, now);
        const limit = matches.find((match) => match.stockId === source.id && match.requestId === request.id)?.quantity ?? 0;
        if (amount > limit) {
          throw new DomainError(limit
            ? `This match changed. Only ${limit} items can be claimed now.`
            : 'This pickup is no longer in the delivery plan.', 409);
        }
      }
      makeSpace(next.pickups,1);
      next.pickups.unshift({
        id: command.id, stockId: source.id, requestId: request.id, quantity: amount,
        volunteer, capacity, eta, status: 'claimed', updatedAt: now, claimedAt: now, pickupBy,
        ...(next.access && {owner:command.actor, expiresAt:pickupBy}),
      });
      message = replacing
        ? `${volunteer} took over the pickup of ${amount} ${source.item.toLowerCase()} for ${request.name}.`
        : `${volunteer} claimed ${amount} ${source.item.toLowerCase()} for ${request.name}.`;
      break;
    }
    case 'reopen':
    case 'free-items': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      const reopening = command.type === 'reopen';
      if (reopening ? !missedPickup(pickup, now) : pickup.status !== 'open') {
        throw new DomainError('This pickup has already changed. Check its current status.', 409);
      }
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      pickup.status = reopening ? 'open' : 'released';
      pickup.updatedAt = now;
      if (reopening) pickup.missedAt = now;
      message = reopening
        ? `The pickup of ${pickup.quantity} ${request.item.toLowerCase()} for ${request.name} is open for another volunteer.`
        : `${pickup.quantity} ${request.item.toLowerCase()} set aside for ${request.name} are available again.`;
      break;
    }
    case 'deliver': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      const received = Object.hasOwn(command, 'received') ? quantity(command.received, 0) : pickup.quantity;
      if (received > pickup.quantity) throw new DomainError(`Enter a number from 0 to ${pickup.quantity}.`);
      if (pickup.status === 'delivered' && (pickup.received ?? pickup.quantity) === received) return workspace;
      if (pickup.status !== 'in_transit') throw new DomainError('This pickup has already changed. Check its current status.', 409);
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      if (pickup.proposal) throw new DomainError('Resolve the pending trip change first.',409);
      const used = metrics.requestUsed.get(request.id);
      // Assign the excess in the same order as workspaceView so either door count can arrive first.
      let excess = Math.max(0, used - request.quantity);
      for (const other of next.pickups) {
        if (other === pickup) break;
        if (other.status === 'in_transit' && other.requestId === request.id) excess = Math.max(0, excess - other.quantity);
      }
      if (received > Math.max(0, pickup.quantity - excess))
        throw new DomainError('Request reduced. Resolve the excess before delivery.',409);
      if (excess > 0) pickup.returnExpected = true;
      pickup.status = 'delivered';
      pickup.receipt = {id:command.id, condition:choice(command.condition || 'Usable',['Usable','Damaged','Wrong size','Other'],'Condition'), at:now, deadline:request.neededBy ?? null,
        accepted:received, rejected:pickup.quantity-received, verified:command.role === 'shelter'};
      pickup.received = received;
      pickup.updatedAt = now;
      message = `${pickup.volunteer} recorded ${received} of ${pickup.quantity} ${request.item.toLowerCase()} received by ${request.name}.`;
      break;
    }
    case 'return-items': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      const back = ['return_due','returned_to_source'].includes(pickup.status);
      if (!back && (pickup.status !== 'delivered' || pickup.received === undefined)) throw new DomainError('This delivery has no items to return.', 409);
      const totalReturned = quantity(command.totalReturned, 1);
      const alreadyReturned = pickup.returned ?? 0;
      if (totalReturned === alreadyReturned) return workspace;
      const writtenOff = pickup.writtenOff ?? 0;
      const reported = openUnits(next, pickup.id);
      if (totalReturned < alreadyReturned || totalReturned > pickup.quantity - (pickup.received ?? 0) - writtenOff) {
        throw new DomainError('The return total has changed or is too high. Check the current pickup.', 409);
      }
      if (totalReturned > pickup.quantity - (pickup.received ?? 0) - writtenOff - reported) {
        throw new DomainError('Some of these items are in an open incident report. Resolve the report to record their return.', 409);
      }
      const source = findRow(next.stock, pickup.stockId, 'Collection point stock');
      pickup.returned = totalReturned;
      if (back) {
        pickup.updatedAt = now;
        if (totalReturned + writtenOff === pickup.quantity) pickup.status = 'returned_to_source';
      }
      message = `${source.name} received ${totalReturned - alreadyReturned} returned ${source.item.toLowerCase()}.`;
      break;
    }
    case 'collect':
    case 'release': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      const transition = transitions[command.type];
      if (pickup.status !== transition.from) throw new DomainError('This pickup has already changed. Check its current status.', 409);
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      if (command.type === 'collect') {
        if (pickup.expiresAt && pickup.expiresAt <= now) throw new DomainError('Reservation expired.',409);
        if (!fresh(request,now)) throw new DomainError('Reconfirm demand first.',409);
        const source = findRow(next.stock,pickup.stockId,'Stock');
        pickup.eta = etaAt(now, travelMinutes(source,request));
        if (request.neededBy && pickup.eta > request.neededBy) throw new DomainError('Arrival would miss the deadline. Contact the shelter.',409);
        pickup.collectedAt = now;
        if (Object.hasOwn(command, 'counted')) {
          const counted = quantity(command.counted, 0);
          if (counted > pickup.quantity) throw new DomainError(`Enter a number from 0 to ${pickup.quantity}.`);
          if (command.planVersion !== undefined && command.planVersion !== workspace.version)
            throw new DomainError('Workspace changed. Check quantities and try again.', 409);
          const short = pickup.quantity - counted;
          if (short) {
            source.notFound = (source.notFound ?? 0) + short;
            pickup.claimedQuantity = pickup.quantity;
            pickup.quantity = counted;
          }
        }
      }
      pickup.status = pickup.quantity === 0 ? 'released' : transition.to;
      pickup.updatedAt = now;
      message = `${pickup.volunteer} ${transition.verb} ${pickup.quantity} ${request.item.toLowerCase()} ${transition.prep} ${request.name}.`;
      break;
    }
    case 'correct-receipt': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      if (pickup.status !== 'delivered') throw new DomainError('Only a recorded delivery can be corrected.', 409);
      const history = pickup.receiptHistory ??= [];
      if (!Number.isInteger(command.expectedRevision) || command.expectedRevision < 0) {
        throw new DomainError('Reload the receipt before correcting it.');
      }
      if (command.expectedRevision !== history.length) {
        throw new DomainError('This receipt was changed by someone else. Review its latest history and try again.', 409);
      }
      if (history.length >= MAX_RECEIPT_CHANGES) throw new DomainError('This receipt has reached its correction limit.', 409);
      const reason = reasonText(command.reason, 'Reason for the correction');
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      const before = { received: pickup.received ?? pickup.quantity, condition: receiptCondition(pickup) };
      const after = {
        received: Object.hasOwn(command, 'received') ? quantity(command.received, 0) : before.received,
        condition: Object.hasOwn(command, 'condition') ? choice(command.condition, CONDITIONS, 'Condition') : before.condition,
      };
      if (after.received === before.received && after.condition === before.condition) {
        throw new DomainError('Change the received quantity or the inspection result.');
      }
      if (after.received > pickup.quantity) throw new DomainError(`Enter a number from 0 to ${pickup.quantity}.`);
      const held = (pickup.returned ?? 0) + (pickup.writtenOff ?? 0) + openUnits(next, pickup.id);
      if (after.received + held > pickup.quantity) {
        throw new DomainError('Returned, written-off or reported items already account for part of this pickup. Resolve them first.', 409);
      }
      if (after.received > before.received &&
          (metrics.requestUsed.get(request.id) ?? 0) - before.received + after.received > request.quantity) {
        throw new DomainError('The shelter’s request is already covered. Raise the request total before increasing this receipt.', 409);
      }
      const impact = position(next, pickup.stockId, pickup.requestId);
      pickup.received = after.received;
      history.push({ id: command.id, kind: 'correction', at: now, actor: command.actor || 'demo', role: command.role || 'demo', reason, before, after });
      message = `${command.role === 'coordinator' ? 'A coordinator' : 'Someone'} corrected the receipt for #${pickup.id.slice(0, 8)} to ${after.received} of ${pickup.quantity} ${request.item.toLowerCase()} received.`;
      impact.after = position(next, pickup.stockId, pickup.requestId);
      history.at(-1).impact = { stock: impact.stock.available, request: impact.request.remaining,
        stockAfter: impact.after.stock.available, requestAfter: impact.after.request.remaining };
      break;
    }
    case 'report-incident': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      if (!['delivered', 'return_due'].includes(pickup.status)) {
        throw new DomainError('Reports can be filed once a delivery is recorded or a return is due.', 409);
      }
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      const incidents = next.incidents ??= [];
      if (incidents.filter((entry) => !entry.archivedAt).length >= MAX_ACTIVE_INCIDENTS) {
        throw new DomainError(`This drive holds up to ${MAX_ACTIVE_INCIDENTS} active incident reports. Archive resolved reports from Incidents first.`, 409);
      }
      if (incidents.length >= MAX_TOTAL_INCIDENTS) {
        throw new DomainError(`This drive has reached its limit of ${MAX_TOTAL_INCIDENTS} incident reports, archived ones included. Start another drive for new reports.`, 409);
      }
      const kind = choice(command.kind, INCIDENT_KINDS, 'Report type');
      const units = quantity(command.quantity);
      const note = cleanText(command.note, 'Description', 160);
      const reportable = unaccountedOf(pickup) - openUnits(next, pickup.id);
      if (units > reportable) {
        throw new DomainError(reportable
          ? `Only ${reportable} ${reportable === 1 ? 'item is' : 'items are'} unreported on this pickup.`
          : 'Every unreceived item on this pickup is already reported or accounted for.', 409);
      }
      incidents.unshift({
        id: command.id, pickupId: pickup.id, requestId: pickup.requestId, stockId: pickup.stockId, item: request.item,
        kind, quantity: units, status: 'reported', note,
        reportedBy: { actor: command.actor || 'demo', role: command.role || 'demo' }, reportedAt: now, updatedAt: now,
        events: [{ id: command.id, type: 'reported', at: now, actor: command.actor || 'demo', role: command.role || 'demo', note }],
      });
      message = `${units} ${request.item.toLowerCase()} reported ${kind} on #${pickup.id.slice(0, 8)} for ${request.name}.`;
      break;
    }
    case 'update-incident': {
      const incident = findRow(next.incidents ?? [], command.targetId, 'Incident report');
      if (command.expectedStatus !== incident.status) throw new DomainError('This report changed. Refresh and review its latest status.', 409);
      if (incident.status !== 'reported' || command.status !== 'investigating') {
        throw new DomainError('A new report can be moved to investigating once.', 409);
      }
      const note = command.note ? cleanText(command.note, 'Note', 160) : undefined;
      incident.status = 'investigating';
      incident.updatedAt = now;
      incident.events.push({ id: command.id, type: 'investigating', at: now, actor: command.actor || 'demo', role: command.role || 'demo', ...(note && { note }) });
      message = `Investigating the ${incident.kind} report on #${incident.pickupId.slice(0, 8)}.`;
      break;
    }
    case 'resolve-incident': {
      const incident = findRow(next.incidents ?? [], command.targetId, 'Incident report');
      if (incident.status === 'resolved') throw new DomainError('This report is already resolved.', 409);
      if (command.expectedStatus !== incident.status) throw new DomainError('This report changed. Refresh and review its latest status.', 409);
      if (incident.events.length >= MAX_INCIDENT_EVENTS) throw new DomainError('This report has reached its history limit.', 409);
      const pickup = findRow(next.pickups, incident.pickupId, 'Pickup');
      const outcome = Object.fromEntries(['returned', 'received', 'writtenOff', 'stillMissing'].map((key) => [key, quantity(command[key] ?? 0, 0)]));
      const note = reasonText(command.note, 'Resolution note');
      if (outcome.returned + outcome.received + outcome.writtenOff + outcome.stillMissing !== incident.quantity) {
        throw new DomainError(`Account for all ${incident.quantity} reported ${incident.quantity === 1 ? 'item' : 'items'} exactly once.`);
      }
      if (outcome.returned > 0 && command.physicallyReturned !== true) {
        throw new DomainError('Confirm that the returned items are physically back at the collection point.');
      }
      if (outcome.received > 0 && (command.shelterConfirmed !== true || pickup.status !== 'delivered')) {
        throw new DomainError('Received items need the shelter’s confirmation on a recorded delivery.');
      }
      if (unaccountedOf(pickup) < incident.quantity) throw new DomainError('The pickup changed. Review it before resolving.', 409);
      const request = findRow(next.requests, pickup.requestId, 'Shelter request');
      if (outcome.received > 0 && (metrics.requestUsed.get(request.id) ?? 0) + outcome.received > request.quantity) {
        throw new DomainError('The shelter’s request is already covered. Raise the request total first.', 409);
      }
      const before = position(next, pickup.stockId, pickup.requestId);
      const receivedBefore = pickup.received ?? pickup.quantity;
      pickup.returned = (pickup.returned ?? 0) + outcome.returned;
      pickup.writtenOff = (pickup.writtenOff ?? 0) + outcome.writtenOff;
      if (!pickup.writtenOff) delete pickup.writtenOff;
      if (outcome.received > 0) {
        pickup.received = receivedBefore + outcome.received;
        const history = pickup.receiptHistory ??= [];
        if (history.length < MAX_RECEIPT_CHANGES) {
          const condition = receiptCondition(pickup);
          history.push({ id: command.id, kind: 'incident', incidentId: incident.id, at: now, actor: command.actor || 'demo', role: command.role || 'demo',
            reason: note, before: { received: receivedBefore, condition }, after: { received: pickup.received, condition } });
        }
      }
      if (pickup.status === 'return_due' && unaccountedOf(pickup) === 0) {
        pickup.status = 'returned_to_source';
        pickup.updatedAt = now;
      }
      const after = position(next, pickup.stockId, pickup.requestId);
      incident.status = 'resolved';
      incident.updatedAt = now;
      incident.resolution = { at: now, actor: command.actor || 'demo', role: command.role || 'demo', note, ...outcome,
        impact: { stock: { id: before.stock.id, name: before.stock.name, before: before.stock.available, after: after.stock.available },
          request: { id: before.request.id, name: before.request.name, before: before.request.remaining, after: after.request.remaining } } };
      incident.events.push({ id: command.id, type: 'resolved', at: now, actor: command.actor || 'demo', role: command.role || 'demo', note });
      const parts = [[outcome.returned, 'returned to stock'], [outcome.received, 'confirmed received'], [outcome.writtenOff, 'written off'], [outcome.stillMissing, 'still missing']]
        .filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
      message = `Resolved the ${incident.kind} report on #${pickup.id.slice(0, 8)}: ${parts.join(', ')}.`;
      break;
    }
    default:
      throw new DomainError('That action is unavailable.');
  }

  const linked = workspace.pickups.find(p => p.id === command.targetId) ??
    workspace.pickups.find(p => p.id === workspace.incidents?.find(i => i.id === command.targetId)?.pickupId);
  next.version += 1;
  next.updatedAt = now;
  // The retained history is bounded so a long-lived drive never fills the single stored document.
  next.applied = [command.id, ...next.applied].slice(0, MAX_APPLIED);
  next.activity = [{ id: command.id, kind: command.type, message, at: now,
    requestId: command.requestId || linked?.requestId || null,
    actor: command.actor || 'demo', role: command.role || 'demo', target: command.targetId || command.id,
    stockId: command.stockId || linked?.stockId || null }, ...next.activity].slice(0, MAX_ACTIVITY);
  return next;
}

export function splitLoad(q, delivered, reserved, total, room) {
  const keep = total - (delivered + reserved - q);
  if (keep < 0 || keep >= q) return null;
  const send = Math.min(q - keep, room);
  return { keep, send, back: q - keep - send };
}

export function alternateFor(source, target) {
  const same = key => source[key].trim().toLowerCase() === target[key].trim().toLowerCase();
  return target.id !== source.id && compatible(source,target) && !target.stale && target.remaining > 0 && !(same('name') && same('area'));
}

function makeSpace(pickups, count) {
  while (pickups.length + count > 180) {
    const index = pickups.findLastIndex(p => p.status === 'released');
    if (index < 0) throw new DomainError('This workspace has reached its pickup limit.', 409);
    pickups.splice(index, 1);
  }
}

// What a proposed change of plan rests on: the run itself and every shelter's need for the same item, as stored.
// A short FNV-1a digest keeps the proposal small; the module also runs in the browser, so no node:crypto.
// DynamoDB maps have no meaningful key order. Lists of stops do.
function orderedJSON(value) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

function planBasis(workspace, pickup) {
  const { proposal, ...run } = pickup;
  const item = workspace.requests.find((request) => request.id === pickup.requestId)?.item;
  const text = orderedJSON([run, workspace.requests.filter((request) => request.item === item)]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

function reviseRun(next, command, now, extraIds) {
  const fields = ['id','type','targetId','sourceTotal','toRequestId','confirmed','planVersion'];
  const {id, targetId, sourceTotal, toRequestId, confirmed, planVersion} = command;
  if (Object.keys(command).some(key => !fields.includes(key)) || confirmed !== true ||
      !Number.isSafeInteger(planVersion) || planVersion < 1 || typeof targetId !== 'string' || !targetId ||
      (toRequestId !== null && (typeof toRequestId !== 'string' || !toRequestId))) {
    throw new DomainError('Review the load and confirm all destinations.');
  }
  quantity(sourceTotal, 0);
  if (planVersion !== next.version) throw new DomainError('Plan changed. Refresh and review this delivery again.',409);
  const parent = findRow(next.pickups, targetId, 'Pickup');
  if (parent.status !== 'in_transit') throw new DomainError('Choose an unchanged collected pickup.',409);
  const view = workspaceView(next, undefined, now);
  const source = findRow(view.requests, parent.requestId, 'Original shelter');
  const target = toRequestId === null ? null : findRow(view.requests, toRequestId, 'Alternate shelter');
  if (target?.archived) throw new DomainError('That shelter request is archived.',409);
  if (target && !alternateFor(source,target)) throw new DomainError('Choose a different shelter with room for this item.',409);
  if (next.access && !view.pickups.find(p=>p.id===targetId).surplus)
    throw new DomainError('Choose a load marked with surplus.',409);
  const baseline = source.delivered + source.reserved - parent.quantity;
  const split = splitLoad(parent.quantity, source.delivered, source.reserved, Math.max(baseline,sourceTotal), target?.remaining ?? 0);
  const firstETA = etaAt(now,15);
  const secondETA = target ? etaAt(now,(split?.keep ? 15 : 0)+travelMinutes(source,target)) : null;
  if (target?.neededBy && secondETA > target.neededBy) throw new DomainError('The estimated detour misses this deadline.',409);
  if (split?.keep && (!fresh(source,now) || (source.neededBy && firstETA > source.neededBy)))
    throw new DomainError('Reconfirm the first stop and deadline.',409);
  if (!split) throw new DomainError('Minimum total is ' + (source.delivered + source.reserved - parent.quantity) + '. Use Edit for totals covering all commitments.',409);
  const ids = [id, ...extraIds];
  const legs = [];
  for (const [leg, amount] of Object.entries(split)) {
    if (!amount) continue;
    const legId = ids[legs.length];
    if (!legId || legs.some(p => p.id === legId) || (legs.length && next.applied.includes(legId))) {
      throw new DomainError('Pickup ID conflict.',409);
    }
    checkId(next, legId);
    legs.push({
      ...parent, id: legId, requestId: leg === 'send' ? target.id : source.id,
      eta:leg === 'send' ? secondETA : firstETA, quantity: amount, status: leg === 'back' ? 'return_due' : 'in_transit',
      ...(leg === 'back' && {returned:0}), updatedAt: now,
      revision: {changeId:id, previousId:parent.id, rootId:parent.revision?.rootId || parent.id, fromRequestId:source.id,
        ...(parent.revision && {rootRequestId:parent.revision.rootRequestId ?? parent.revision.fromRequestId}),
        previousQuantity:parent.quantity, previousTotal:source.quantity, revisedTotal:sourceTotal, leg, at:now},
    });
  }
  for (const leg of legs) delete leg.proposal;
  next.pickups.splice(next.pickups.indexOf(parent),1);
  makeSpace(next.pickups,legs.length);
  next.pickups.unshift(...legs);
  findRow(next.requests,source.id,'Request').quantity = sourceTotal;
  return `${parent.volunteer} · ${parent.quantity} ${source.item.toLowerCase()} · ${source.name} total ${source.quantity} → ${sourceTotal}. Keep ${split.keep}. ${target ? 'Send ' + split.send + ' to ' + target.name + '. ' : ''}Return ${split.back}.`;
}

function checkId(workspace,id) {
  if ([...workspace.stock,...workspace.requests,...workspace.pickups,...(workspace.incidents ?? []),...(workspace.shelters ?? [])].some(row => row.id === id || row.revision?.previousId === id)) {
    throw new DomainError('Record ID already used. Refresh and retry.',409);
  }
}

// Browser preview of an import: the same rules the server applies when the import is confirmed.
export const previewImport = (workspace, kind, rows, options = {}, now = new Date().toISOString()) =>
  importPlan(workspace, kind, rows, options, now, { DomainError, cleanText, PRIORITIES, readTime });
