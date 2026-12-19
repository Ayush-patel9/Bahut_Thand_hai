import { entryFor } from './ledger.mjs';
import { ledgerOn } from './store.mjs';

// The one way a drive is saved. Every accepted version writes its passbook line in the same transaction, so a
// change cannot reach storage without its line. Building the line must never stop a blanket: if it throws, the
// change still goes through with an empty line marked as a problem, and the tally then fails openly.
export async function commitWorkspace(store, { id, before, after, action = {}, actor = null, at = new Date().toISOString() }) {
  const expected = before ? before.version : undefined;
  if (typeof store.commit !== 'function') return store.put(id, after, expected);
  // WARMROUTE_LEDGER=off (emergencies only): the drive alone, through the same method, so nothing else changes.
  if (!ledgerOn()) return store.commit(id, after, expected, null);
  if (after.ledgerFrom == null) after.ledgerFrom = after.version;
  let entry;
  try {
    entry = entryFor({ drive: id, before, after, action, actor: actor ?? { role: 'system' }, at });
  } catch (error) {
    console.error('Passbook line failed:', error.message);
    entry = { drive: id, version: after.version, from: before ? before.version : 0, at, actionId: action.id ?? null,
      kind: action.type ?? 'create', actor: null, role: actor?.role ?? 'system', moves: [], labels: {}, problem: String(error.message).slice(0, 200) };
  }
  return store.commit(id, after, expected, entry);
}
