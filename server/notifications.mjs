// Notification centre and Web Push reminders for private drives.
// Each member has one item, `note:{drive}:{actor}`, holding preferences, push subscriptions and their newest alerts.
// Items are separate from the workspace so an alert never changes the drive version or invalidates a plan.
import { DomainError } from './domain.mjs';
import { cleanSubscription, publicKey, pushMode, sendPush } from './push.mjs';

export const REMIND_MINUTES = 15;
const MAX_ITEMS = 40;
const MAX_KEYS = 240;
const MAX_SUBSCRIPTIONS = 3;
const ACTIVE = ['claimed', 'in_transit'];

export const CATEGORIES = {
  deadlines: 'Pickup deadlines',
  expiries: 'Expired reservations',
  deliveries: 'Delivery confirmations',
  changes: 'Changes to needs, routes and assignments',
};
export const ROLE_CATEGORIES = {
  volunteer: ['deadlines', 'expiries', 'deliveries', 'changes'],
  shelter: ['deliveries', 'changes'],
  coordinator: ['expiries', 'deliveries', 'changes'],
};

// Alerts are read on phones and lock screens, so times are written out in India time rather than as raw UTC.
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
export const when = (iso) => `${clock.format(new Date(iso))} IST`;

const keyFor = (id, actor) => `note:${id}:${actor}`;
const blank = (actor) => ({ actor, prefs: {}, subscriptions: [], items: [], keys: [], version: 0 });

function memberOf(state, member) {
  if (!state.access) throw new DomainError('Notifications need a private drive.', 403);
  if (!ROLE_CATEGORIES[member.role]) throw new DomainError('Your invite does not allow this action.', 403);
}

const enabled = (item, role, category) => ROLE_CATEGORIES[role].includes(category) && item.prefs[category] !== false;

// ---------------------------------------------------------------------------------------------------------------
// Which events does a committed change cause? Pure, so it is easy to test.
// ---------------------------------------------------------------------------------------------------------------

const requestName = (state, id) => state.requests.find((r) => r.id === id)?.name ?? 'the shelter';
const unitsOf = (state, p) => `${p.quantity} ${state.requests.find((r) => r.id === p.requestId)?.item?.toLowerCase() ?? 'items'}`;

export function eventsFor(before, after, context = {}) {
  const events = [];
  const add = (to, category, key, title, body, extra = {}) => events.push({ to, category, key, title, body, ...extra });
  const owner = (p) => ({ actor: p.owner });
  const shelter = (requestId) => ({ role: 'shelter', scope: requestId });
  const coordinators = { role: 'coordinator' };
  const old = new Map(before.pickups.map((p) => [p.id, p]));
  const fresh = after.pickups.filter((p) => !old.has(p.id));

  for (const p of after.pickups) {
    const b = old.get(p.id);
    if (!b) continue;
    const where = requestName(after, p.requestId);
    if (p.proposal && b.proposal?.id !== p.proposal.id && p.owner) {
      add(owner(p), 'changes', `proposal:${p.proposal.id}`, 'Route change needs your approval',
        `The delivery to ${where} was changed. Open Pickups to accept or decline.`, { pickupId: p.id });
    }
    if (b.status === 'claimed' && p.status === 'released' && context.type === 'expire') {
      if (p.owner) add(owner(p), 'expiries', `expired:${p.id}`, 'Your reservation expired',
        `The pickup for ${where} was not collected in time and the items were released.`, { pickupId: p.id });
      add(coordinators, 'expiries', `expired:${p.id}`, 'A reservation expired',
        `${p.volunteer} did not collect ${unitsOf(after, p)} for ${where}. The items are available again.`, { pickupId: p.id });
    }
    if (b.owner && p.owner && b.owner !== p.owner && p.status !== 'released') {
      add(owner(b), 'changes', `reassigned:${p.id}:${p.assignedAt ?? after.version}`, 'Your pickup was reassigned',
        `A coordinator moved the pickup for ${where} to ${p.volunteer}.`, { pickupId: p.id });
      add(owner(p), 'changes', `assigned:${p.id}:${p.assignedAt ?? after.version}`, 'A pickup was assigned to you',
        `You now have ${unitsOf(after, p)} for ${where}${p.status === 'claimed' ? (p.pickupBy ? `. Collect it by ${when(p.pickupBy)}` : '') : ''}.`, { pickupId: p.id });
    }
    if (b.status === 'claimed' && p.status === 'open' && p.owner) {
      add(owner(p), 'changes', `reopened:${p.id}`, 'Your pickup was reopened',
        `A coordinator opened the pickup for ${where} to another volunteer.`, { pickupId: p.id });
    }
    if (b.status === 'claimed' && p.status === 'in_transit') {
      add(shelter(p.requestId), 'deliveries', `collected:${p.id}`, 'Items are on the way',
        `${p.volunteer} collected ${unitsOf(after, p)} for ${where}.`, { pickupId: p.id });
    }
    if (b.status === 'in_transit' && p.status === 'delivered') {
      const short = p.received !== undefined && p.received < p.quantity;
      const text = `${where} received ${p.received ?? p.quantity} of ${p.quantity}.`;
      if (p.owner) add(owner(p), 'deliveries', `delivered:${p.id}`, short ? 'Delivery confirmed with a shortfall' : 'Delivery confirmed', text, { pickupId: p.id });
      add(coordinators, 'deliveries', `delivered:${p.id}`, short ? 'Delivery received short' : 'Delivery received', `${p.volunteer}: ${text}`, { pickupId: p.id });
    }
    if (ACTIVE.includes(b.status) && ACTIVE.includes(p.status)) {
      if (b.pickupBy && p.pickupBy && b.pickupBy !== p.pickupBy && p.owner) {
        add(owner(p), 'changes', `time:${p.id}:${p.pickupBy}`, 'Pickup time changed',
          `Collect the items for ${where} by ${when(p.pickupBy)}.`, { pickupId: p.id });
      }
      if (b.quantity !== p.quantity && p.owner) {
        add(owner(p), 'changes', `quantity:${p.id}:${p.quantity}`, 'Your load changed',
          `The load for ${where} is now ${p.quantity} instead of ${b.quantity}.`, { pickupId: p.id });
      }
    }
    if (ACTIVE.includes(b.status) && p.status === 'released' && context.type !== 'expire' && p.owner && p.owner !== context.actor
        && !fresh.some((n) => n.requestId === p.requestId && n.stockId === p.stockId && n.owner && n.owner !== p.owner)) {
      add(owner(p), 'changes', `released:${p.id}`, 'Your pickup was cancelled',
        `The pickup for ${where} is no longer needed.`, { pickupId: p.id });
    }
  }

  for (const n of fresh) {
    const where = requestName(after, n.requestId);
    // A new claim over a released one is a hand-over to another volunteer.
    const previous = after.pickups.find((p) => old.has(p.id) && p.status === 'released' && [...ACTIVE, 'open'].includes(old.get(p.id).status) &&
      p.requestId === n.requestId && p.stockId === n.stockId && p.owner && n.owner && p.owner !== n.owner);
    if (previous) {
      add(owner(previous), 'changes', `reassigned:${previous.id}`, 'Your pickup was reassigned',
        `${n.volunteer} took over the pickup for ${where}.`, { pickupId: previous.id });
      add(owner(n), 'changes', `assigned:${n.id}`, 'A pickup was assigned to you',
        `You took over ${unitsOf(after, n)} for ${where}${n.pickupBy ? `. Collect it by ${when(n.pickupBy)}` : ''}.`, { pickupId: n.id });
      add({ role: 'coordinator' }, 'changes', `reassigned:${previous.id}`, 'A pickup was reassigned',
        `${previous.volunteer} → ${n.volunteer} for ${where}.`, { pickupId: n.id });
    }
    if (n.revision && n.revision.leg !== 'back') {
      add(shelter(n.requestId), 'changes', `reroute:${n.id}`, n.revision.leg === 'send' ? 'A delivery was rerouted to you' : 'Your delivery was adjusted',
        `${unitsOf(after, n)} will now arrive for ${where}.`, { pickupId: n.id });
    }
    if (n.revision?.leg === 'back') {
      add(coordinators, 'changes', `return:${n.id}`, 'Items are returning to the depot',
        `${unitsOf(after, n)} from a rerouted delivery will be returned.`, { pickupId: n.id });
    }
  }

  const priorRequests = new Map(before.requests.map((r) => [r.id, r]));
  for (const r of after.requests) {
    const b = priorRequests.get(r.id);
    if (!b || (b.quantity === r.quantity && b.neededBy === r.neededBy && b.priority === r.priority)) continue;
    const key = `request:${r.id}:${after.version}`;
    const detail = `${r.name} now needs ${r.quantity}${r.neededBy ? ` by ${when(r.neededBy)}` : ''} (${r.priority}).`;
    for (const p of after.pickups) {
      if (p.requestId === r.id && ACTIVE.includes(p.status) && p.owner) {
        add(owner(p), 'changes', `${key}:${p.id}`, 'A shelter changed its request', detail, { pickupId: p.id });
      }
    }
    add(coordinators, 'changes', key, 'A shelter changed its request', detail);
    add(shelter(r.id), 'changes', key, 'Your request was updated', detail);
  }
  return events;
}

// Pickups that are close to their deadline and still waiting for collection.
export function remindersFor(state, now) {
  const at = Date.parse(now);
  return state.pickups.filter((p) => p.status === 'claimed' && p.owner && p.pickupBy &&
    Date.parse(p.pickupBy) > at && Date.parse(p.pickupBy) - at <= REMIND_MINUTES * 60000)
    .map((p) => ({
      to: { actor: p.owner }, category: 'deadlines', key: `deadline:${p.id}:${p.pickupBy}`, pickupId: p.id, ref: p.pickupBy,
      title: 'Pickup deadline soon',
      body: `Collect the items for ${requestName(state, p.requestId)} by ${when(p.pickupBy)}.`,
    }));
}

// A reminder is stale once its pickup was collected, released or moved to another time.
export function outdated(item, state) {
  return item.category === 'deadlines' && item.pickupId &&
    !state.pickups.some((p) => p.id === item.pickupId && p.status === 'claimed' && p.pickupBy === item.ref);
}

function recipientsOf(state, to, skipActor) {
  const seen = new Set();
  return (state.access ?? []).filter((m) => m.actor && !m.disabled && !seen.has(m.actor) && seen.add(m.actor) &&
    !(m.until && m.until <= Date.now()) && m.actor !== skipActor &&
    (to.actor ? m.actor === to.actor : m.role === to.role && (to.scope === undefined || m.scope === to.scope)));
}

async function write(store, id, build) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await store.get(id);
    const next = build(structuredClone(Array.isArray(current?.items) ? current : blank()));
    if (next === null) return null;
    next.version = (current?.version ?? 0) + 1;
    if (await store.put(id, next, current?.version)) return next;
    if (attempt) await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * attempt));
  }
  throw new DomainError('Another update arrived first. Try again.', 409);
}

// ---------------------------------------------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------------------------------------------

export async function deliver(store, id, state, events, now, { actor } = {}) {
  const jobs = new Map();
  for (const event of events) {
    for (const member of recipientsOf(state, event.to, actor)) {
      if (!jobs.has(member.actor)) jobs.set(member.actor, { member, events: [] });
      jobs.get(member.actor).events.push(event);
    }
  }
  let sent = 0;
  await Promise.all([...jobs.values()].map(async ({ member, events: mine }) => {
    const added = [];
    const item = await write(store, keyFor(id, member.actor), (note) => {
      note.actor = member.actor;
      const known = new Set(note.keys);
      added.length = 0;
      for (const event of mine) {
        if (!enabled(note, member.role, event.category) || known.has(event.key)) continue;
        known.add(event.key);
        const entry = { id: `${event.key}`, category: event.category, title: event.title, body: event.body, at: now, read: false,
          ...(event.pickupId && { pickupId: event.pickupId }), ...(event.ref && { ref: event.ref }) };
        added.push(entry);
        note.items.unshift(entry);
        note.keys.unshift(event.key);
      }
      if (!added.length) return null;
      note.items = note.items.filter((entry) => !outdated(entry, state)).slice(0, MAX_ITEMS);
      note.keys = note.keys.slice(0, MAX_KEYS);
      return note;
    });
    if (!item) return;
    sent += added.length;
    await pushTo(store, id, member.actor, item, added);
  }));
  return { notified: sent };
}

async function pushTo(store, id, actor, item, added) {
  if (pushMode() === 'off' || !item.subscriptions.length) return;
  const gone = new Set();
  for (const entry of added) {
    const payload = JSON.stringify({ title: entry.title, body: entry.body, tag: entry.pickupId ? `${entry.category}:${entry.pickupId}` : entry.id, drive: id, url: `/#workspace=${id}` });
    await Promise.all(item.subscriptions.map(async (sub) => {
      const result = await sendPush(sub, payload);
      if (result.gone) gone.add(sub.endpoint);
    }));
  }
  if (gone.size) {
    await write(store, keyFor(id, actor), (note) => {
      note.subscriptions = note.subscriptions.filter((sub) => !gone.has(sub.endpoint));
      return note;
    }).catch(() => {});
  }
}

// Called after every committed change. It never fails the caller's action.
export async function notify(store, id, before, after, context) {
  if (!after.access) return;
  try {
    return await deliver(store, id, after, eventsFor(before, after, context), new Date().toISOString(), context);
  } catch (error) {
    console.error('Notification failed:', error.name, error.message);
  }
}

// Called by the scheduler for each drive that has a reminder window open. Re-running it sends nothing new.
export async function remind(store, id, state, now) {
  if (!state.access) return { notified: 0 };
  return deliver(store, id, state, remindersFor(state, now), now, {});
}

// ---------------------------------------------------------------------------------------------------------------
// Member-facing operations
// ---------------------------------------------------------------------------------------------------------------

function summary(note, member, state, id) {
  const items = note.items.filter((entry) => !outdated(entry, state));
  return {
    items,
    unread: items.filter((entry) => !entry.read).length,
    categories: ROLE_CATEGORIES[member.role].map((key) => ({ key, label: CATEGORIES[key], enabled: note.prefs[key] !== false })),
    push: { mode: pushMode(), publicKey: publicKey(), subscribed: note.subscriptions.length > 0, devices: note.subscriptions.length },
    drive: id,
  };
}

export async function readNotifications(store, id, state, member) {
  memberOf(state, member);
  const note = await store.get(keyFor(id, member.actor));
  return summary(Array.isArray(note?.items) ? note : blank(member.actor), member, state, id);
}

export async function changeNotifications(store, id, state, member, body, now) {
  memberOf(state, member);
  const key = keyFor(id, member.actor);
  const op = body.op;
  const apply = {
    read: (note) => {
      const ids = Array.isArray(body.ids) ? new Set(body.ids.filter((x) => typeof x === 'string').slice(0, 100)) : null;
      if (!body.all && !ids?.size) throw new DomainError('Choose what to mark as read.');
      for (const entry of note.items) if (body.all || ids.has(entry.id)) entry.read = true;
      return note;
    },
    unread: (note) => {
      const ids = new Set((Array.isArray(body.ids) ? body.ids : []).filter((x) => typeof x === 'string').slice(0, 100));
      if (!ids.size) throw new DomainError('Choose what to mark as unread.');
      for (const entry of note.items) if (ids.has(entry.id)) entry.read = false;
      return note;
    },
    clear: (note) => { note.items = note.items.filter((entry) => !entry.read); return note; },
    prefs: (note) => {
      if (!body.prefs || typeof body.prefs !== 'object' || Array.isArray(body.prefs)) throw new DomainError('Send the preferences to change.');
      for (const [name, value] of Object.entries(body.prefs)) {
        if (!ROLE_CATEGORIES[member.role].includes(name) || typeof value !== 'boolean') throw new DomainError('Unknown notification preference.');
        note.prefs[name] = value;
      }
      return note;
    },
    subscribe: (note) => {
      if (pushMode() === 'off') throw new DomainError('Push notifications are not set up on this server.', 409);
      let subscription;
      try { subscription = cleanSubscription(body.subscription); } catch (error) { throw new DomainError(error.message, error.status ?? 400); }
      note.subscriptions = [subscription, ...note.subscriptions.filter((sub) => sub.endpoint !== subscription.endpoint)].slice(0, MAX_SUBSCRIPTIONS);
      return note;
    },
    unsubscribe: (note) => {
      note.subscriptions = typeof body.endpoint === 'string' ? note.subscriptions.filter((sub) => sub.endpoint !== body.endpoint) : [];
      return note;
    },
    test: (note) => {
      const entry = { id: `test:${now}`, category: 'changes', title: 'WarmRoute test notification', body: 'Notifications and reminders work on this device.', at: now, read: false };
      note.items = [entry, ...note.items].slice(0, MAX_ITEMS);
      Object.assign(body, { added: entry });
      return note;
    },
  }[op];
  if (!apply) throw new DomainError('Choose a notification action.');
  const note = await write(store, key, (current) => { current.actor = member.actor; return apply(current); });
  if (op === 'test') await pushTo(store, id, member.actor, note, [body.added]);
  return summary(note, member, state, id);
}
