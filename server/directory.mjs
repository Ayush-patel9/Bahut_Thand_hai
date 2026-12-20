// Shelter and volunteer directories for private drives.
// Records live in the workspace document (`shelters`, `volunteers`) so every change is versioned, conditionally written
// and audited like any other command. Volunteer records are keyed by the member's access ID (`actor`).
export const TRANSPORT = ['On foot', 'Bicycle', 'Motorcycle', 'Car', 'Van', 'Truck'];
export const AVAILABILITY = ['available', 'unavailable'];
export const MAX_SHELTERS = 40;
export const MAX_VOLUNTEERS = 40;
const LIVE = ['claimed', 'in_transit', 'return_due'];
const MAX_ASSIGNMENTS = 5;

export const liveLoad = (workspace, actor, exceptId) => workspace.pickups.filter((p) => p.owner === actor && p.id !== exceptId &&
  (['claimed', 'in_transit', 'return_due'].includes(p.status) ||
   (p.status === 'delivered' && p.quantity > (p.received ?? p.quantity) + (p.returned ?? 0) + (p.writtenOff ?? 0))));

const sameShelter = (shelter, request) => request.shelterId ? request.shelterId === shelter.id
  : request.name.trim().toLowerCase() === shelter.name.trim().toLowerCase() && request.area.trim().toLowerCase() === shelter.area.trim().toLowerCase();

function optionalText(tools, value, label, max) {
  if (value === undefined || value === null || value === '') return null;
  return tools.cleanText(value, label, max);
}

function phone(tools, value) {
  const text = optionalText(tools, value, 'Phone number', 20);
  if (text !== null && !/^\+?[0-9][0-9 ()-]{5,18}[0-9]$/.test(text)) throw new tools.DomainError('Enter a phone number with digits, spaces, brackets or dashes.');
  return text;
}

function eligibility(next, actor, quantity, exceptId, tools) {
  const member = next.access.find((a) => a.actor === actor && a.role === 'volunteer');
  if (!member || member.disabled) throw new tools.DomainError('Choose an active volunteer.', 409);
  const profile = (next.volunteers ?? []).find((v) => v.actor === actor);
  if (profile && profile.availability === 'unavailable') throw new tools.DomainError(`${profile.name} is marked unavailable.`, 409);
  if (profile && quantity > profile.capacity) throw new tools.DomainError(`${profile.name} can carry ${profile.capacity} items. This load is ${quantity}.`, 409);
  if (liveLoad(next, actor, exceptId).length) throw new tools.DomainError('That volunteer must finish or return their current load first.', 409);
  return profile;
}

export function directoryCommand(next, command, now, tools) {
  const { DomainError, cleanText, choice, quantity, findRow, setMapPoint, readTime } = tools;
  if (!next.access) throw new DomainError('Directories need a private drive.', 403);
  next.shelters ??= [];
  next.volunteers ??= [];
  const bool = (value, label) => {
    if (typeof value !== 'boolean') throw new DomainError(`${label} must be yes or no.`);
    return value;
  };
  switch (command.type) {
    case 'add-shelter':
    case 'edit-shelter': {
      const adding = command.type === 'add-shelter';
      if (adding && next.shelters.length >= MAX_SHELTERS) throw new DomainError(`The directory holds up to ${MAX_SHELTERS} shelters.`, 409);
      const record = adding ? { id: command.id, active: true, createdAt: now, verifiedAt: null } : findRow(next.shelters, command.targetId, 'Shelter');
      if (adding || command.name !== undefined) record.name = cleanText(command.name, 'Shelter name', 80);
      if (adding || command.area !== undefined) record.area = cleanText(command.area, 'Locality', 60);
      if (adding || command.capacity !== undefined) record.capacity = quantity(command.capacity, 0);
      if (adding || command.hours !== undefined) {
        const hours = optionalText(tools, command.hours, 'Opening hours', 60);
        if (hours) record.hours = hours; else delete record.hours;
      }
      if (command.verified !== undefined) {
        const verified = bool(command.verified, 'Verification');
        if (verified && !record.verifiedAt) record.verifiedAt = now;
        if (!verified) record.verifiedAt = null;
      }
      if (command.mapPoint !== undefined) setMapPoint(record, command.mapPoint);
      const duplicate = next.shelters.find((s) => s.id !== record.id && s.active && s.name.toLowerCase() === record.name.toLowerCase() && s.area.toLowerCase() === record.area.toLowerCase());
      if (duplicate) throw new DomainError('A shelter with this name and locality is already in the directory.', 409);
      record.updatedAt = now;
      if (adding) next.shelters.unshift(record);
      return `${adding ? 'Added' : 'Updated'} ${record.name} in the shelter directory.`;
    }
    case 'set-shelter-active': {
      const record = findRow(next.shelters, command.targetId, 'Shelter');
      const active = bool(command.active, 'Status');
      if (record.active === active) throw new DomainError('This shelter is already ' + (active ? 'active.' : 'deactivated.'), 409);
      record.active = active;
      record.updatedAt = now;
      return `${record.name} was ${active ? 'reactivated' : 'deactivated'} in the shelter directory.`;
    }
    case 'add-volunteer': {
      if (!command.hash) throw new DomainError('Coordinator only.', 403);
      if (next.volunteers.length >= MAX_VOLUNTEERS) throw new DomainError(`The directory holds up to ${MAX_VOLUNTEERS} volunteers.`, 409);
      const record = {
        actor: command.id, name: cleanText(command.name, 'Volunteer name', 48), transport: choice(command.transport, TRANSPORT, 'Transport'),
        capacity: quantity(command.capacity), availability: choice(command.availability ?? 'available', AVAILABILITY, 'Availability'),
        active: true, createdAt: now, updatedAt: now,
      };
      const contact = phone(tools, command.phone);
      if (contact) record.phone = contact;
      next.access.push({ actor: command.id, role: 'volunteer', scope: null, hash: command.hash });
      next.volunteers.unshift(record);
      return `Invited ${record.name} as a volunteer (${record.transport.toLowerCase()}, up to ${record.capacity} items).`;
    }
    case 'edit-volunteer': {
      const actor = command.targetId;
      const member = next.access.find((a) => a.actor === actor && a.role === 'volunteer');
      if (!member) throw new DomainError('Volunteer could not be found.', 404);
      if (command.role === 'volunteer' && command.actor !== actor) throw new DomainError('You can only edit your own profile.', 403);
      let record = next.volunteers.find((v) => v.actor === actor);
      if (!record) {
        if (next.volunteers.length >= MAX_VOLUNTEERS) throw new DomainError(`The directory holds up to ${MAX_VOLUNTEERS} volunteers.`, 409);
        record = { actor, name: cleanText(command.name, 'Volunteer name', 48), transport: choice(command.transport, TRANSPORT, 'Transport'),
          capacity: quantity(command.capacity), availability: 'available', active: !member.disabled, createdAt: now };
        next.volunteers.unshift(record);
      }
      if (command.name !== undefined) record.name = cleanText(command.name, 'Volunteer name', 48);
      if (command.transport !== undefined) record.transport = choice(command.transport, TRANSPORT, 'Transport');
      if (command.capacity !== undefined) record.capacity = quantity(command.capacity);
      if (command.availability !== undefined) record.availability = choice(command.availability, AVAILABILITY, 'Availability');
      if (command.phone !== undefined) {
        const contact = phone(tools, command.phone);
        if (contact) record.phone = contact; else delete record.phone;
      }
      record.updatedAt = now;
      return command.role === 'volunteer' ? `${record.name} updated their availability and transport.` : `Updated ${record.name} in the volunteer directory.`;
    }
    case 'set-volunteer-active': {
      const actor = command.targetId;
      const member = next.access.find((a) => a.actor === actor && a.role === 'volunteer');
      if (!member) throw new DomainError('Volunteer could not be found.', 404);
      const active = bool(command.active, 'Status');
      if (Boolean(member.disabled) === !active) throw new DomainError('This volunteer is already ' + (active ? 'active.' : 'deactivated.'), 409);
      if (active) delete member.disabled; else member.disabled = true;
      const record = next.volunteers.find((v) => v.actor === actor);
      if (record) { record.active = active; record.updatedAt = now; }
      const live = next.pickups.filter((p) => p.owner === actor && LIVE.includes(p.status)).length;
      return `${record?.name ?? 'A volunteer'} was ${active ? 'reactivated' : 'deactivated'}.` +
        (!active && live ? ` ${live} live ${live === 1 ? 'assignment needs' : 'assignments need'} reassigning.` : '');
    }
    case 'reissue-invite': {
      if (!command.hash) throw new DomainError('Coordinator only.', 403);
      const member = next.access.find((a) => a.actor === command.targetId && a.role === 'volunteer');
      if (!member) throw new DomainError('Volunteer could not be found.', 404);
      member.hash = command.hash;
      delete member.credential;
      const record = next.volunteers.find((v) => v.actor === member.actor);
      return `Replaced the invitation for ${record?.name ?? 'a volunteer'}. The old link and any saved passkey no longer work.`;
    }
    case 'reassign': {
      const pickup = findRow(next.pickups, command.targetId, 'Pickup');
      if (!pickup.owner || !LIVE.includes(pickup.status)) throw new DomainError('Only a pickup with a volunteer on it can be reassigned.', 409);
      if (pickup.proposal) throw new DomainError('Resolve the pending trip change first.', 409);
      if (typeof command.toActor !== 'string' || command.toActor === pickup.owner) throw new DomainError('Choose a different volunteer.', 409);
      const profile = eligibility(next, command.toActor, pickup.quantity, pickup.id, tools);
      const name = profile?.name ?? cleanText(command.volunteer, 'Volunteer name', 48);
      const reason = optionalText(tools, command.reason, 'Reason', 120);
      const pickupBy = command.pickupBy === undefined || command.pickupBy === null || command.pickupBy === '' ? null : readTime(command.pickupBy, 'pickup');
      let eta = null;
      if (pickupBy) {
        if (pickup.status !== 'claimed') throw new DomainError('The pickup time can only change before collection.', 409);
        if (pickupBy <= now) throw new DomainError('Choose a pickup time in the future.');
        const request = next.requests.find((r) => r.id === pickup.requestId);
        if (request?.neededBy && request.neededBy > now && pickupBy >= request.neededBy) throw new DomainError('Choose a pickup time before the shelter needs the items.');
        // The arrival estimate moves with the pickup time, keeping the same travel time.
        const start = pickup.pickupBy ?? pickup.claimedAt;
        const travel = pickup.eta && start ? Date.parse(pickup.eta) - Date.parse(start) : 0;
        eta = new Date(Date.parse(pickupBy) + Math.max(0, travel)).toISOString();
        if (request?.neededBy && eta > request.neededBy) throw new DomainError('With this pickup time the volunteer would arrive after the shelter’s deadline. Choose an earlier time.');
      }
      const history = pickup.assignments ??= [];
      history.push({ actor: pickup.owner, volunteer: pickup.volunteer, from: pickup.assignedAt ?? pickup.updatedAt ?? now, to: now, by: command.actor,
        ...(reason && { reason }) });
      if (history.length > MAX_ASSIGNMENTS) history.shift();
      pickup.owner = command.toActor;
      pickup.volunteer = name;
      pickup.assignedAt = now;
      pickup.updatedAt = now;
      if (pickupBy) { pickup.pickupBy = pickupBy; pickup.expiresAt = pickupBy; pickup.eta = eta; }
      const request = next.requests.find((r) => r.id === pickup.requestId);
      return `Reassigned ${pickup.quantity} ${request?.item.toLowerCase() ?? 'items'} for ${request?.name ?? 'a shelter'} to ${name}.`;
    }
    default:
      throw new DomainError('That action is unavailable.');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Read model. Computed from the same ledger the rest of the app uses, never stored.
// ---------------------------------------------------------------------------------------------------------------

const rate = (part, whole) => whole ? Math.round(100 * part / whole) : null;

function shelterStats(shelter, view) {
  const requests = view.requests.filter((r) => sameShelter(shelter, r));
  const live = requests.filter((r) => !r.stale);
  const current = live.filter((r) => r.outstanding > 0);
  const past = requests.filter((r) => r.stale || r.outstanding <= 0);
  const requested = live.reduce((n, r) => n + r.quantity, 0);
  const delivered = live.reduce((n, r) => n + Math.min(r.delivered, r.quantity), 0);
  const ids = new Set(requests.map((r) => r.id));
  const deliveries = view.pickups.filter((p) => ids.has(p.requestId) && p.status === 'delivered');
  return {
    ...shelter, verified: Boolean(shelter.verifiedAt),
    current: current.length, past: past.length, requested, delivered, fulfilmentRate: rate(delivered, requested), deliveries: deliveries.length,
    requests: requests.slice(0, 12).map((r) => ({ id: r.id, item: r.item, size: r.size, quantity: r.quantity, delivered: r.delivered, outstanding: r.outstanding, priority: r.priority, neededBy: r.neededBy, past: past.includes(r) })),
  };
}

function volunteerStats(row, view) {
  const mine = view.pickups.filter((p) => p.owner === row.actor);
  const live = mine.filter((p) => LIVE.includes(p.status));
  const done = mine.filter((p) => p.status === 'delivered');
  const dated = done.filter((p) => p.receipt?.deadline);
  const onTime = dated.filter((p) => (p.receipt.at ?? p.updatedAt) <= p.receipt.deadline).length;
  const name = (p) => view.requests.find((r) => r.id === p.requestId);
  const away = view.pickups.flatMap((p) => (p.assignments ?? []).filter((a) => a.actor === row.actor).map((a) => ({ pickupId: p.id, request: name(p)?.name, from: a.from, to: a.to, reason: a.reason, now: p.volunteer })));
  return {
    ...row,
    assignments: live.map((p) => ({ pickupId: p.id, status: p.status, quantity: p.quantity, item: name(p)?.item, request: name(p)?.name, pickupBy: p.pickupBy, eta: p.eta })),
    loadUnits: live.reduce((n, p) => n + p.quantity, 0),
    completedTrips: done.length, onTimeRate: rate(onTime, dated.length), onTimeKnown: dated.length,
    reassignedAway: away.slice(0, 10),
  };
}

export function directoryView(state, view, member) {
  if (!state.access) return undefined;
  const volunteers = state.volunteers ?? [];
  if (member.role === 'volunteer') {
    const record = volunteers.find((v) => v.actor === member.actor);
    return record ? { profile: volunteerStats({ ...record, listed: true }, view) } : { profile: null };
  }
  if (member.role === 'shelter') {
    const request = state.requests.find((r) => r.id === member.scope);
    const shelter = (state.shelters ?? []).find((s) => request && sameShelter(s, request));
    const { requests: _hidden, ...own } = shelter ? shelterStats(shelter, view) : {};
    return { shelter: shelter ? own : null };
  }
  if (member.role !== 'coordinator') return undefined;
  const listed = new Set(volunteers.map((v) => v.actor));
  const rows = [
    ...volunteers.map((v) => ({ ...v, listed: true })),
    ...state.access.filter((a) => a.role === 'volunteer' && !listed.has(a.actor)).map((a) => ({
      actor: a.actor, name: 'Invited volunteer ' + a.actor.slice(0, 4), listed: false, active: !a.disabled, availability: 'available', transport: null, capacity: null })),
  ].map((row) => {
    const access = state.access.find((a) => a.actor === row.actor);
    return volunteerStats({ ...row, active: !access?.disabled, passkey: Boolean(access?.credential) }, view);
  });
  const shelters = (state.shelters ?? []).map((s) => shelterStats(s, view));
  return {
    shelters, volunteers: rows,
    team: {
      active: rows.filter((v) => v.active).length,
      available: rows.filter((v) => v.active && v.availability === 'available' && !v.assignments.length).length,
      onTrip: rows.filter((v) => v.assignments.length).length,
      unitsInFlight: rows.reduce((n, v) => n + v.loadUnits, 0),
    },
    limits: { shelters: MAX_SHELTERS, volunteers: MAX_VOLUNTEERS },
  };
}
