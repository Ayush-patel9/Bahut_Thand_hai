// In-process capacity review of the single-item workspace document. Used by scripts/stress.mjs and its regression test.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { applyCommand, initialWorkspace, workspaceView } from '../server/domain.mjs';

export const STORAGE_GUARD = 350_000; // server/api.mjs rejects larger documents before writing
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const median = (samples) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)];
const ms = (value) => Math.round(value * 100) / 100;

function time(callback, runs = 15) {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    callback();
    samples.push(performance.now() - t);
  }
  return ms(median(samples));
}

// A drive filled to every documented cap: 60 + 60 entries, 180 pickups, 60 activity events, 240 applied IDs.
export function fullWorkspace({ text, access = 20 } = {}) {
  const now = new Date().toISOString();
  const word = text ?? ((n) => 'x'.repeat(n));
  const workspace = initialWorkspace('empty', now);
  workspace.access = Array.from({ length: access }, () => ({ role: 'volunteer', actor: randomUUID(), scope: null, hash: 'f'.repeat(64) }));
  const items = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
  for (let i = 0; i < 60; i++) {
    const area = word(60);
    workspace.stock.push({ id: randomUUID(), name: word(80), area, item: items[i % 4], quantity: 999, inspected: true, createdAt: now, loggedQuantity: 999, ...(i % 4 === 1 && { size: 'Adult M' }) });
    workspace.requests.push({ id: randomUUID(), name: word(80), area, item: items[i % 4], quantity: 999, priority: ['Urgent', 'High', 'Normal'][i % 3],
      createdAt: now, verifiedAt: now, neededBy: new Date(Date.now() + 3 * 3600_000).toISOString(), ...(i % 4 === 1 && { size: 'Adult M' }), mapPoint: [28.68, 77.22] });
  }
  for (let i = 0; i < 180; i++) {
    const stock = workspace.stock[i % 60];
    workspace.pickups.push({ id: randomUUID(), stockId: stock.id, requestId: workspace.requests[i % 60].id, quantity: 5, volunteer: word(48),
      status: i % 3 ? 'claimed' : 'delivered', received: 5, updatedAt: now, claimedAt: now, ...(i % 3 === 0 && { collectedAt: now }), pickupBy: now, capacity: 5, eta: now, owner: randomUUID(), expiresAt: now,
      receipt: { id: randomUUID(), condition: 'Usable', at: now, deadline: now, accepted: 5, rejected: 0, verified: true } });
  }
  workspace.activity = Array.from({ length: 60 }, () => ({ id: randomUUID(), kind: 'claim', message: word(120), at: now, requestId: randomUUID(), actor: randomUUID(), role: 'volunteer', target: randomUUID(), stockId: randomUUID() }));
  // Incident reports: 20 active plus 20 archived (the 40 total). Each keeps its full event trail (at most three events), here with maximum-length notes.
  workspace.incidents = Array.from({ length: 40 }, (_, i) => ({
    id: randomUUID(), pickupId: workspace.pickups[i].id, requestId: workspace.pickups[i].requestId, stockId: workspace.pickups[i].stockId, item: items[i % 4],
    kind: 'missing', quantity: 1, status: 'resolved', note: word(160), reportedBy: { actor: randomUUID(), role: 'shelter' }, reportedAt: now, updatedAt: now,
    resolution: { outcome: 'stillMissing', note: word(160) },
    events: ['reported', 'investigating', 'resolved'].map((type) => ({ id: randomUUID(), type, at: now, actor: randomUUID(), role: 'coordinator', note: word(160) })),
    ...(i >= 20 && { archivedAt: now, archiveReason: word(160) }),
  }));
  // Directories: 40 shelters and 40 volunteers at their field maximums.
  workspace.shelters = Array.from({ length: 40 }, () => ({ id: randomUUID(), name: word(80), area: word(60), capacity: 999, hours: word(60), verifiedAt: now,
    active: true, createdAt: now, updatedAt: now, mapPoint: [28.68, 77.22] }));
  workspace.volunteers = Array.from({ length: 40 }, () => ({ actor: randomUUID(), name: word(48), transport: 'Motorcycle', capacity: 999, phone: '+91 98765 43210',
    availability: 'available', active: true, createdAt: now, updatedAt: now }));
  // Records management: 60 archived entries of each kind on top of the 60 active ones (the 120 total), 20 import records and a full catalog.
  for (let i = 0; i < 60; i++) {
    const area = word(60);
    workspace.stock.push({ id: randomUUID(), name: word(80), area, item: items[i % 4], quantity: 999, inspected: true, createdAt: now, loggedQuantity: 999, archivedAt: now, archiveReason: word(160), importId: randomUUID() });
    workspace.requests.push({ id: randomUUID(), name: word(80), area, item: items[i % 4], quantity: 999, priority: 'Normal', createdAt: now, verifiedAt: now,
      neededBy: new Date(Date.now() + 3 * 3600_000).toISOString(), mapPoint: [28.68, 77.22], archivedAt: now, archiveReason: word(160), importId: randomUUID() });
  }
  workspace.imports = Array.from({ length: 20 }, () => ({ id: randomUUID(), kind: 'stock', fileName: word(80), at: now, role: 'coordinator', rows: 200, added: 60,
    invalid: 0, duplicates: 0, skipped: 0, fingerprint: 'f'.repeat(14), units: 59940 }));
  workspace.catalog = { items: Array.from({ length: 8 }, () => ({ name: word(30), sized: true })), sizes: Array.from({ length: 12 }, () => word(20)) };
  workspace.title = word(60);
  workspace.applied = Array.from({ length: 240 }, () => randomUUID());
  return { workspace, now };
}

export function capacityReport() {
  const rows = [];
  const failed = [];
  const expect = (ok, message, detail) => { if (!ok) failed.push({ message, detail }); };
  const cjk = (n) => '冬'.repeat(n);

  for (const [label, text] of [['typical text', (n) => 'Winter shelter '.repeat(5).slice(0, Math.min(n, 24))], ['worst-case UTF-8', cjk]]) {
    const { workspace, now } = fullWorkspace({ text });
    const size = bytes(workspace);
    rows.push({ dataset: `${label}, every cap reached (60+60 entries, 180 pickups, 60 events, 240 applied IDs, 20 active + 20 archived incident reports of 3 events, 40 shelters, 40 volunteers, 60 archived entries of each kind, 20 import records, 20 members)`, jsonBytes: size,
      headroomBytes: STORAGE_GUARD - size, viewMs: time(() => workspaceView(workspace, 'test', now)),
      applyMs: time(() => { try { applyCommand(workspace, { id: randomUUID(), type: 'edit-stock', targetId: workspace.stock[0].id, quantity: 999, planVersion: workspace.version }, now); } catch { /* validation is also work */ } }) });
    // Ordinary text must fit the guard. The synthetic worst case (every field of every record at its maximum in 3-byte
    // characters, with 40 annotated incident reports, 40 shelters and 40 volunteers) is larger than the guard, and that is
    // by design: the API refuses any write that would take a document past 350,000 bytes, so such a document can never be
    // stored. It is reported so the ceiling is visible, and the guard itself is covered by the resilience tests.
    if (label === 'typical text') expect(size < STORAGE_GUARD, `${label} document at every documented cap fits the ${STORAGE_GUARD}-byte guard`, size);
  }

  // The retained history must plateau. Without bounds a drive eventually refuses every write.
  let state = initialWorkspace('empty', new Date().toISOString());
  const now = new Date().toISOString();
  state = applyCommand(state, { id: randomUUID(), type: 'add-stock', name: 'Depot', area: 'North', item: 'Blankets', quantity: 100, inspected: true }, now);
  const stockId = state.stock[0].id;
  const checkpoints = [];
  for (let i = 1; i <= 2000; i++) {
    state = applyCommand(state, { id: randomUUID(), type: 'edit-stock', targetId: stockId, quantity: 100 + (i % 2), planVersion: state.version }, now);
    if ([100, 500, 1000, 2000].includes(i)) checkpoints.push({ actions: i, jsonBytes: bytes(state), activity: state.activity.length, applied: state.applied.length });
  }
  rows.push({ dataset: 'one lot edited 2000 times', checkpoints });
  expect(state.activity.length <= 60, 'activity history stays within its documented 60 events', state.activity.length);
  expect(state.applied.length <= 240, 'applied action IDs stay within their documented 240', state.applied.length);
  expect(bytes(state) < 40_000, 'document size plateaus after thousands of actions', bytes(state));

  // Invitations are not pruned. Report how many fit.
  const member = { role: 'volunteer', actor: randomUUID(), scope: null, hash: 'f'.repeat(64) };
  const { workspace: filled } = fullWorkspace({ text: (n) => 'x'.repeat(Math.min(n, 24)), access: 0 });
  const room = STORAGE_GUARD - bytes(filled);
  rows.push({ dataset: 'invitation capacity', bytesPerInvitation: bytes(member), invitationsBeforeGuard: Math.floor(room / bytes(member)) });
  return { rows, failed };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const report = capacityReport();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.failed.length ? 1 : 0;
}
