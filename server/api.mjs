import { commit } from './build-info.mjs';
import {expired} from './sweep.mjs';
import {passkey} from './passkeys.mjs';
import { clearEnded, readLocations, shareLocation } from './tracking.mjs';
import { authorize, digest, identify, present } from './access.mjs';
import { randomUUID } from 'node:crypto';
import { applyCommand, DomainError, initialWorkspace } from './domain.mjs';
import { changeNotifications, notify, readNotifications } from './notifications.mjs';
import { analyticsReport, readFilters } from './analytics.mjs';
import { commitWorkspace } from './commit.mjs';
import { readPassbook } from './passbook.mjs';

export const MAX_BODY = 12_000;
// Only a bulk import may be larger: up to 200 spreadsheet rows.
export const MAX_IMPORT_BODY = 96_000;
// Every retry re-reads the drive and repeats the version-conditional write, so a valid change is never applied twice.
const MAX_ATTEMPTS = 14;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WORKSPACE_ROUTE = /^\/api\/workspaces\/([^/]+)(\/actions|\/passkey|\/location|\/notifications|\/analytics|\/ledger)?$/;

export function json(statusCode, data) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    body: JSON.stringify(data),
  };
}

function parseBody(body, limit = MAX_BODY) {
  if (Buffer.byteLength(body) > limit) throw new DomainError('This request is too large.', 413);
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    throw new DomainError('Send a valid JSON object.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DomainError('Send a valid JSON object.');
  return value;
}

export function requiresJson(method, contentType) {
  return method === 'POST' && contentType?.split(';', 1)[0].trim().toLowerCase() !== 'application/json';
}

export async function api({ method, path, query, body = '', authorization, origin, expected }, store) {
  const allowBlank = process.env.WARMROUTE_DEMO_ONLY !== 'true';
  const view = (state,member) => ({...present(state,store.mode,member),allowBlank,commit});
  try {
    if (method === 'GET' && path === '/api/health') return json(200, { storage: store.mode, commit });
    if (method === 'POST' && path === '/api/workspaces') {
      const { mode } = parseBody(body);
      // story and own are demo drives (anyone with the link, expiring), so the public stack may create them too.
      if (!['demo','empty','replay','history','story','own'].includes(mode)) throw new DomainError('Choose a demo or an empty workspace.');
      if (mode === 'empty' && !allowBlank) throw new DomainError('This server only creates demo workspaces.',403);
      const id = randomUUID();
      const workspace = initialWorkspace(mode);
      const key = mode === 'empty' ? randomUUID() : null;
      if (key) workspace.access = [{role:'coordinator',actor:randomUUID(),hash:digest(key)}];
      if (!await commitWorkspace(store, { id, before: null, after: workspace, action: { type: 'create' }, actor: { role: 'system' } })) {
        throw new DomainError('Please try creating the workspace again.', 409);
      }
      return json(201, { id, key, workspace: view(workspace,identify(workspace,'Bearer '+key)) });
    }

    const match = WORKSPACE_ROUTE.exec(path);
    if (!match || !UUID.test(match[1])) throw new DomainError('Workspace not found.', 404);
    const [, id, actionPath] = match;

    if (actionPath==='/passkey' && method==='POST')
      return json(200,await passkey(store,id,authorization,origin,expected,parseBody(body)));
    if (actionPath === '/location') {
      if (!['GET', 'POST'].includes(method)) throw new DomainError('Method unavailable.', 405);
      return json(200, await location(store, id, authorization, method === 'POST' ? parseBody(body) : null));
    }
    if (actionPath === '/notifications') {
      if (!['GET', 'POST'].includes(method)) throw new DomainError('Method unavailable.', 405);
      const state = await store.get(id);
      if (!state) throw new DomainError('Workspace not found.', 404);
      const member = identify(state, authorization);
      return json(200, { notifications: method === 'GET'
        ? await readNotifications(store, id, state, member)
        : await changeNotifications(store, id, state, member, parseBody(body), new Date().toISOString()) });
    }
    if (actionPath === '/ledger') {
      if (method !== 'GET') throw new DomainError('Method unavailable.', 405);
      const state = await store.get(id);
      if (!state) throw new DomainError('Workspace not found.', 404);
      return json(200, { ledger: await readPassbook(store, id, state, identify(state, authorization)) });
    }
    if (actionPath === '/analytics') {
      // Filters travel in a JSON body because neither HTTP adapter forwards query strings.
      if (method !== 'POST') throw new DomainError('Method unavailable.', 405);
      const state = await store.get(id);
      if (!state) throw new DomainError('Workspace not found.', 404);
      const member = identify(state, authorization);
      if (!['coordinator', 'demo'].includes(member.role)) throw new DomainError('Only coordinators can view drive analytics.', 403);
      const now = new Date().toISOString();
      // Expiries due now are applied in memory so the figures match what the next read will store.
      return json(200, { analytics: analyticsReport(expired(state, now), readFilters(parseBody(body), now), now) });
    }
    const read = method === 'GET' && !actionPath;
    if (!read && (method !== 'POST' || !actionPath)) throw new DomainError('Method unavailable.',405);
    const large = !read && Buffer.byteLength(body) > MAX_BODY;
    let command = null;
    if (!read) {
      try { command = parseBody(body, MAX_IMPORT_BODY); }
      catch (error) { throw large ? new DomainError('This request is too large.', 413) : error; }
      if (large && command.type !== 'import-records') throw new DomainError('This request is too large.', 413);
    }
    if (command && (typeof command.id !== 'string' || !UUID.test(command.id))) throw new DomainError('A valid action ID is required.');
    const ids = [randomUUID(),randomUUID()];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      // After losing a conditional write, wait a random, growing moment so concurrent writers stop colliding.
      if (attempt) await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(250, 8 * 2 ** attempt)));
      const workspace = await store.get(id);
      if (!workspace) throw new DomainError('Workspace not found.',404);
      const member = identify(workspace,authorization);
      const now = new Date().toISOString();
      const current = expired(workspace,now);
      if (current !== workspace) {
        if (!await commitWorkspace(store, { id, before: workspace, after: current, action: { type: 'expire' }, actor: { role: 'system', actor: 'clock' }, at: now })) continue;
        await clearEnded(store,id,workspace,current);
        await notify(store, id, workspace, current, { type: 'expire', actor: 'clock' });
        if (!read) continue;
      }
      if (read) {
        // A page that already shows this version gets a short answer instead of the whole drive (the 2 s refresh).
        const known = query?.get?.('known');
        if (known && /^\d+$/.test(known) && Number(known) === current.version) return json(200, { unchanged: true, version: current.version });
        return json(200,{workspace:view(current,member)});
      }
      authorize(current,member,command);
      const input = {...command,role:member.role,actor:member.actor};
      if (['invite', 'add-volunteer', 'reissue-invite'].includes(input.type)) {
        if (!UUID.test(input.key)) throw new DomainError('Invalid invitation.');
        input.hash = digest(input.key);
      }
      const next = applyCommand(current,input,now,ids);
      if(next!==current && next.access) {
        for(const p of next.pickups) {
          if(p.status!=='in_transit') delete p.handoff;
          else if(!p.handoff || p.revision?.changeId===command.id || (command.type==='reassign' && command.targetId===p.id))
            p.handoff=randomUUID().replaceAll('-','').slice(0,12);
        }
      }
      // Leave headroom for the wrapper, attribute names and nested document overhead.
      if (next !== workspace && Buffer.byteLength(JSON.stringify(next)) > 350000) {
        throw new DomainError('Workspace storage limit reached. Start another workspace.',409);
      }
      if (next === workspace || await commitWorkspace(store, { id, before: workspace, after: next, action: command, actor: member, at: now })) {
        // A delivered, released or cancelled trip stops its location sharing in the same request.
        if (next !== workspace) await clearEnded(store, id, workspace, next);
        if (next !== workspace) await notify(store, id, workspace, next, { type: command.type, actor: member.actor });
        return json(200, { workspace: view(next,member) });
      }
    }
    // Every try lost to another writer: the change was not refused, so the client may send the same action again.
    const busy = new DomainError('Another update arrived first. Refresh and try again.', 409);
    busy.retry = true;
    throw busy;
  } catch (error) {
    if (error instanceof DomainError) return json(error.status, { error: error.message, ...(error.retry && { retry: true }) });
    console.error('Workspace request failed:', error.name, error.message);
    return json(500, { error: 'WarmRoute could not reach its storage. Try again in a moment.' });
  }
}

// Live positions live outside the workspace document so a ping never changes its version or invalidates a plan.
async function location(store, id, authorization, update) {
  const workspace = await store.get(id);
  if (!workspace) throw new DomainError('Workspace not found.', 404);
  const member = identify(workspace, authorization);
  const now = new Date().toISOString();
  if (update) return shareLocation(store, id, workspace, member, update, now);
  return readLocations(store, id, workspace, member, now);
}
