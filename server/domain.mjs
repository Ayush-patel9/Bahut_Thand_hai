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
    { id: 'n2', name: 'Umeed Transit Home', area: 'Lajpat Nagar', item: 'Jackets', quantity: 35, priority: 'High', createdAt: at(125) },
    { id: 'n3', name: 'Dwarka Community Shelter', area: 'Dwarka', item: 'Blankets', quantity: 40, priority: 'High', createdAt: at(100) },
    { id: 'n4', name: 'Seva Community Home', area: 'Saket', item: 'Sweaters', quantity: 28, priority: 'Normal', createdAt: at(80) },
  ];
  workspace.pickups = [
    { id: 'p1', stockId: 's1', requestId: 'n1', quantity: 24, volunteer: 'Ananya', status: 'delivered', updatedAt: at(56) },
    { id: 'p2', stockId: 's2', requestId: 'n2', quantity: 12, volunteer: 'Kabir', status: 'delivered', updatedAt: at(46) },
    { id: 'p3', stockId: 's3', requestId: 'n3', quantity: 12, volunteer: 'Meera', status: 'in_transit', updatedAt: at(24) },
    { id: 'p4', stockId: 's2', requestId: 'n2', quantity: 8, volunteer: 'Aarav', status: 'claimed', updatedAt: at(12) },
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
    stockUsed.set(pickup.stockId, (stockUsed.get(pickup.stockId) ?? 0) + pickup.quantity);
    requestUsed.set(pickup.requestId, (requestUsed.get(pickup.requestId) ?? 0) + pickup.quantity);
    if (pickup.status === 'delivered') {
      delivered.set(pickup.requestId, (delivered.get(pickup.requestId) ?? 0) + pickup.quantity);
    }
  }
  return { stockUsed, requestUsed, delivered };
}

export function workspaceView(workspace, storage) {
  const { stockUsed, requestUsed, delivered } = counts(workspace);
  const stock = workspace.stock.map((entry) => ({ ...entry, available: entry.quantity - (stockUsed.get(entry.id) ?? 0) }));
  const requests = workspace.requests.map((entry) => {
    const fulfilled = delivered.get(entry.id) ?? 0;
    const committed = requestUsed.get(entry.id) ?? 0;
    return { ...entry, delivered: fulfilled, reserved: committed - fulfilled, remaining: entry.quantity - committed };
  }).sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.createdAt.localeCompare(b.createdAt));

  const matches = [];
  const unallocated = new Map(stock.map((entry) => [entry.id, entry.available]));
  for (const request of requests) {
    let remaining = request.remaining;
    const candidates = stock.filter((entry) => entry.item === request.item && unallocated.get(entry.id) > 0)
      .map((entry) => ({ ...entry, sameArea: entry.area.toLowerCase() === request.area.toLowerCase() }))
      .sort((a, b) => Number(b.sameArea) - Number(a.sameArea) || b.available - a.available || a.name.localeCompare(b.name));
    for (const entry of candidates) {
      const quantity = Math.min(remaining, unallocated.get(entry.id));
      if (quantity === 0) continue;
      matches.push({ stockId: entry.id, requestId: request.id, quantity, sameArea: entry.sameArea });
      unallocated.set(entry.id, unallocated.get(entry.id) - quantity);
      remaining -= quantity;
    }
  }

  return {
    mode: workspace.mode, version: workspace.version, updatedAt: workspace.updatedAt, storage,
    stock, requests, matches, pickups: workspace.pickups, activity: workspace.activity,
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

function findRow(rows, id, label) {
  const row = rows.find((entry) => entry.id === id);
  if (!row) throw new DomainError(`${label} could not be found.`, 404);
  return row;
}

const transitions = {
  collect: { from: 'claimed', to: 'in_transit', verb: 'collected', prep: 'for' },
  deliver: { from: 'in_transit', to: 'delivered', verb: 'delivered', prep: 'to' },
  release: { from: 'claimed', to: 'released', verb: 'released', prep: 'for' },
};

export function applyCommand(workspace, command, now) {
  if (workspace.applied.includes(command.id)) return workspace;
  const next = structuredClone(workspace);
  const metrics = counts(next);
  let message;

  switch (command.type) {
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
      const used = (isStock ? metrics.stockUsed : metrics.requestUsed).get(entry.id) ?? 0;
      const amount = quantity(command.quantity, 0);
      if (amount < used) throw new DomainError(`At least ${used} items are already committed or delivered.`, 409);
      entry.quantity = amount;
      if (!isStock) entry.priority = choice(command.priority, PRIORITIES, 'Priority');
      message = `${entry.name} updated ${entry.item.toLowerCase()} to ${amount} total.`;
      break;
    }
    case 'claim': {
      const source = findRow(next.stock, command.stockId, 'Collection point stock');
      const request = findRow(next.requests, command.requestId, 'Shelter request');
      if (source.item !== request.item) throw new DomainError('The pickup item must match the shelter request.');
      const volunteer = cleanText(command.volunteer, 'Volunteer name', 48);
      const amount = quantity(command.quantity);
      const available = source.quantity - (metrics.stockUsed.get(source.id) ?? 0);
      const remaining = request.quantity - (metrics.requestUsed.get(request.id) ?? 0);
      const limit = Math.min(available, remaining);
      if (amount > limit) {
        throw new DomainError(limit
          ? `This match changed. Only ${limit} items can be claimed now.`
          : 'This match is already covered or its stock is no longer available.', 409);
      }
      if (next.pickups.length >= 180) {
        const releasedIndex = next.pickups.findLastIndex((pickup) => pickup.status === 'released');
        if (releasedIndex < 0) throw new DomainError('This workspace has reached its pickup limit.', 409);
        next.pickups.splice(releasedIndex, 1);
      }
      next.pickups.unshift({
        id: command.id, stockId: source.id, requestId: request.id, quantity: amount,
        volunteer, status: 'claimed', updatedAt: now,
      });
      message = `${volunteer} claimed ${amount} ${source.item.toLowerCase()} for ${request.name}.`;
      break;
    }
    case 'collect':
    case 'deliver':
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
