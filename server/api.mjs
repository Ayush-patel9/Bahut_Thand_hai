import { randomUUID } from 'node:crypto';
import { applyCommand, DomainError, initialWorkspace, workspaceView } from './domain.mjs';

export const MAX_BODY = 12_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WORKSPACE_ROUTE = /^\/api\/workspaces\/([^/]+)(\/actions)?$/;

export function json(statusCode, data) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    body: JSON.stringify(data),
  };
}

function parseBody(body) {
  if (Buffer.byteLength(body) > MAX_BODY) throw new DomainError('This request is too large.', 413);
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

export async function api({ method, path, body = '' }, store) {
  const allowBlank = process.env.WARMROUTE_DEMO_ONLY !== 'true';
  const view = workspace => ({ ...workspaceView(workspace, store.mode), allowBlank });
  try {
    if (method === 'GET' && path === '/api/health') return json(200, { storage: store.mode });
    if (method === 'POST' && path === '/api/workspaces') {
      const { mode } = parseBody(body);
      if (mode !== 'demo' && mode !== 'empty') throw new DomainError('Choose a demo or an empty workspace.');
      if (mode === 'empty' && !allowBlank) throw new DomainError('This server only creates demo workspaces.', 403);
      const id = randomUUID();
      const workspace = initialWorkspace(mode);
      if (!await store.put(id, workspace)) throw new DomainError('Please try creating the workspace again.', 409);
      return json(201, { id, workspace: view(workspace) });
    }

    const match = WORKSPACE_ROUTE.exec(path);
    if (!match || !UUID.test(match[1])) throw new DomainError('Workspace not found.', 404);
    const [, id, actionPath] = match;

    if (method === 'GET' && !actionPath) {
      const workspace = await store.get(id);
      if (!workspace) throw new DomainError('Workspace not found.', 404);
      return json(200, { workspace: view(workspace) });
    }
    if (method !== 'POST' || !actionPath) throw new DomainError('This operation is unavailable.', 405);

    const command = parseBody(body);
    if (typeof command.id !== 'string' || !UUID.test(command.id)) {
      throw new DomainError('A valid action ID is required.');
    }
    const ids = command.type === 'revise-run' ? [randomUUID(), randomUUID()] : [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const workspace = await store.get(id);
      if (!workspace) throw new DomainError('Workspace not found.', 404);
      const next = applyCommand(workspace, command, new Date().toISOString(), ids);
      // Leave headroom for the wrapper, attribute names and nested document overhead.
      if (next !== workspace && Buffer.byteLength(JSON.stringify(next)) > 350000) {
        throw new DomainError('Workspace storage limit reached. Start another workspace.',409);
      }
      if (next === workspace || await store.put(id, next, workspace.version)) {
        return json(200, { workspace: view(next) });
      }
    }
    throw new DomainError('Another update arrived first. Refresh and try again.', 409);
  } catch (error) {
    if (error instanceof DomainError) return json(error.status, { error: error.message });
    console.error('Workspace request failed:', error.name, error.message);
    return json(500, { error: 'WarmRoute could not reach its storage. Try again in a moment.' });
  }
}
