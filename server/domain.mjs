export const ITEMS = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
export const PRIORITIES = ['Urgent', 'High', 'Normal'];

export class DomainError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function initialWorkspace(mode, now = new Date().toISOString()) {
  const at = (minutes) => new Date(Date.parse(now) - minutes * 60_000).toISOString();
  const workspace = {
    mode, version: 1, updatedAt: now,
    stock: [], requests: [], pickups: [], activity: [], applied: [],
  };
  if (mode === 'empty') return workspace;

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
    { id: 'p1', stockId: 's1', requestId: 'n1', quantity: 24, volunteer: 'Ananya', status: 'delivered', updatedAt: at(56) },
    { id: 'p2', stockId: 's2', requestId: 'n2', quantity: 12, volunteer: 'Kabir', status: 'delivered', updatedAt: at(46) },
    { id: 'p3', stockId: 's3', requestId: 'n3', quantity: 12, volunteer: 'Meera', status: 'in_transit', updatedAt: at(24) },
    { id: 'p4', stockId: 's2', requestId: 'n2', quantity: 8, volunteer: 'Aarav', status: 'claimed', updatedAt: at(12), pickupBy: at(5) },
  ];
  workspace.activity = [
    { id: 'a1', kind: 'claim', message: 'Aarav claimed 8 jackets for Umeed Transit Home.', at: at(12) },
    { id: 'a2', kind: 'collect', message: 'Meera collected 12 blankets for Dwarka Community Shelter.', at: at(24) },
    { id: 'a3', kind: 'deliver', message: 'Kabir delivered 12 jackets to Umeed Transit Home.', at: at(46) },
    { id: 'a4', kind: 'deliver', message: 'Ananya delivered 24 blankets to Yamuna Night Shelter.', at: at(56) },
  ];
  return workspace;
}

function counts(workspace) {
  const stockUsed = new Map();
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

function planMatches(stock, requests) {
  const groups = new Map();
  const matchesByRequest = new Map();
  for (const request of requests) {
    if (!request.remaining) continue;
    const key = JSON.stringify([request.priority, request.neededBy ?? null, request.item]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(request);
    matchesByRequest.set(request.id, []);
  }
  const unallocated = new Map(stock.map((entry) => [entry.id, entry.available]));
  for (const group of groups.values()) {
    const sources = stock.filter((entry) => entry.item === group[0].item && unallocated.get(entry.id) > 0);
    const supply = sources.reduce((sum, entry) => sum + unallocated.get(entry.id), 0);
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
          unallocated.get(entry.id) > 0 && (entry.area.toLowerCase() === request.area.toLowerCase()) === local)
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
  const pickups = workspace.pickups.map((entry) => ({
    ...entry, missed: missedPickup(entry, now),
    unaccounted: entry.status === 'return_due' ? entry.quantity - entry.returned : entry.status === 'delivered' ? entry.quantity - (entry.received ?? entry.quantity) - (entry.returned ?? 0) : 0,
  }));
  const pickupsByRequest = new Map();
  for (const pickup of pickups) {
    if (!pickupsByRequest.has(pickup.requestId)) pickupsByRequest.set(pickup.requestId, []);
    pickupsByRequest.get(pickup.requestId).push(pickup);
  }
  const stock = workspace.stock.map((entry) => ({ ...entry, available: entry.quantity - (stockUsed.get(entry.id) ?? 0) }));
  const deadlineOrder = (request) => request.neededBy ? Number(request.neededBy <= now) : 2;
  const requests = workspace.requests.map((entry) => {
    const fulfilled = delivered.get(entry.id) ?? 0;
    const committed = requestUsed.get(entry.id) ?? 0;
    const deliveries = pickupsByRequest.get(entry.id) ?? [];
    const deliveredOnTime = entry.neededBy ? deliveries.reduce((sum, pickup) =>
      sum + (pickup.status === 'delivered' && pickup.updatedAt <= entry.neededBy ? (pickup.received ?? pickup.quantity) : 0), 0) : null;
    const needsVolunteer = deliveries.reduce((sum, pickup) =>
      sum + (pickup.missed || pickup.status === 'open' ? pickup.quantity : 0), 0);
    return {
      ...entry, delivered: fulfilled, reserved: committed - fulfilled, remaining: entry.quantity - committed,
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
  const matches = planMatches(stock, requests);

  return {
    mode: workspace.mode, version: workspace.version, updatedAt: workspace.updatedAt, storage,
    checkedAt: now, stock, requests, matches, pickups, activity: workspace.activity,
  };
}

function cleanText(value, label, max = 80) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new DomainError(`${label} must be between 1 and ${max} characters.`);
  }
  return value.trim();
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
    case 'revise-run':
      message = reviseRun(next, command, now, extraIds);
      break;
    case 'add-stock':
    case 'add-request': {
      const isStock = command.type === 'add-stock';
      const list = isStock ? next.stock : next.requests;
      if (list.length >= 60) throw new DomainError('This demo workspace holds up to 60 entries of each kind.', 409);
      const entry = {
        id: command.id, name: cleanText(command.name, isStock ? 'Collection point' : 'Shelter'),
        area: cleanText(command.area, 'Locality', 60), item: choice(command.item, ITEMS, 'Item'),
        quantity: quantity(command.quantity),
      };
      if (!isStock) {
        entry.priority = choice(command.priority, PRIORITIES, 'Priority');
        entry.createdAt = now;
        entry.neededBy = readTime(command.neededBy, 'delivery');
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
      const revised = !isStock && next.pickups.some(p => p.revision &&
        (p.requestId === entry.id || p.revision.fromRequestId === entry.id));
      if ((revised || command.planVersion !== undefined) && command.planVersion !== workspace.version) {
        throw new DomainError('This edit is out of date. Refresh and reopen the edit form.', 409);
      }
      const used = (isStock ? metrics.stockUsed : metrics.requestUsed).get(entry.id) ?? 0;
      const amount = quantity(command.quantity, 0);
      if (amount < used) throw new DomainError(`At least ${used} items are already committed or delivered.`, 409);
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
      const volunteer = cleanText(command.volunteer, 'Volunteer name', 48);
      const pickupBy = pickupTime(command.pickupBy, request.neededBy, now, replacing || Boolean(request.neededBy));
      const amount = previous?.quantity ?? quantity(command.quantity);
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
        volunteer, status: 'claimed', updatedAt: now, pickupBy,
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
      pickup.status = 'delivered';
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
      if (totalReturned < alreadyReturned || totalReturned > pickup.quantity - (pickup.received ?? 0)) {
        throw new DomainError('The return total has changed or is too high. Check the current pickup.', 409);
      }
      const source = findRow(next.stock, pickup.stockId, 'Collection point stock');
      pickup.returned = totalReturned;
      if (back) {
        pickup.updatedAt = now;
        if (totalReturned === pickup.quantity) pickup.status = 'returned_to_source';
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
      pickup.status = transition.to;
      pickup.updatedAt = now;
      message = `${pickup.volunteer} ${transition.verb} ${pickup.quantity} ${request.item.toLowerCase()} ${transition.prep} ${request.name}.`;
      break;
    }
    default:
      throw new DomainError('That action is unavailable.');
  }

  next.version += 1;
  next.updatedAt = now;
  next.applied = [command.id, ...next.applied].slice(0, 240);
  next.activity = [{ id: command.id, kind: command.type, message, at: now }, ...next.activity].slice(0, 60);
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
  return target.id !== source.id && target.item === source.item && target.remaining > 0 && !(same('name') && same('area'));
}

function makeSpace(pickups, count) {
  while (pickups.length + count > 180) {
    const index = pickups.findLastIndex(p => p.status === 'released');
    if (index < 0) throw new DomainError('This workspace has reached its pickup limit.', 409);
    pickups.splice(index, 1);
  }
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
  if (parent.status !== 'in_transit' || parent.revision) throw new DomainError('Choose an unchanged collected pickup.',409);
  const view = workspaceView(next, undefined, now);
  const source = findRow(view.requests, parent.requestId, 'Original shelter');
  const target = toRequestId === null ? null : findRow(view.requests, toRequestId, 'Alternate shelter');
  if (target && !alternateFor(source,target)) throw new DomainError('Choose a different shelter with room for this item.',409);
  const split = splitLoad(parent.quantity, source.delivered, source.reserved, sourceTotal, target?.remaining ?? 0);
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
      quantity: amount, status: leg === 'back' ? 'return_due' : 'in_transit',
      ...(leg === 'back' && {returned:0}), updatedAt: now,
      revision: {changeId:id, previousId:parent.id, fromRequestId:source.id,
        previousQuantity:parent.quantity, previousTotal:source.quantity, revisedTotal:sourceTotal, leg, at:now},
    });
  }
  next.pickups.splice(next.pickups.indexOf(parent),1);
  makeSpace(next.pickups,legs.length);
  next.pickups.unshift(...legs);
  findRow(next.requests,source.id,'Request').quantity = sourceTotal;
  return `${parent.volunteer} · ${parent.quantity} ${source.item.toLowerCase()} · ${source.name} total ${source.quantity} → ${sourceTotal}. Keep ${split.keep}. ${target ? 'Send ' + split.send + ' to ' + target.name + '. ' : ''}Return ${split.back}.`;
}

function checkId(workspace,id) {
  if ([...workspace.stock,...workspace.requests,...workspace.pickups].some(row => row.id === id || row.revision?.previousId === id)) {
    throw new DomainError('Record ID already used. Refresh and retry.',409);
  }
}
