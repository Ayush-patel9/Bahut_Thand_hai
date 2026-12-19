import { createHash } from 'node:crypto';
import { DomainError, workspaceView } from './domain.mjs';
import { directoryView } from './directory.mjs';
import { holdersOf } from './ledger.mjs';

export const digest = key => createHash('sha256').update(key).digest('hex');

export function identify(state, authorization) {
  if (!state.access) return {role:'demo', actor:'demo'};
  const key = authorization?.startsWith('Bearer ') && authorization.slice(7);
  const member = key && state.access.find(a => a.hash === digest(key));
  if (!member || (member.until && member.until<=Date.now())) throw new DomainError('Open your private invitation link to continue.',403);
  if (member.disabled) throw new DomainError('A coordinator paused your access. Ask them to reactivate it.',403);
  const {role,actor,scope} = member;
  return {role,actor,scope,passkey:Boolean(member.credential)};
}

export function present(state, storage, member) {
  const view=workspaceView(state,storage);
  for(const p of view.pickups) if(member.role!=='volunteer' || p.owner!==member.actor) delete p.handoff;
  // Incident reports can describe lost or damaged goods, so each role sees only the reports it may act on.
  const owners=new Map(view.pickups.map(p=>[p.id,p.owner]));
  view.incidents=view.incidents.filter(i=>['coordinator','demo'].includes(member.role) ||
    (member.role==='shelter' && i.requestId===member.scope) ||
    (member.role==='volunteer' && (i.reportedBy.actor===member.actor || owners.get(i.pickupId)===member.actor)));
  if(!['coordinator','demo'].includes(member.role)) view.imports=[];
  // Who holds every unit is worked out from the whole drive, before any role filtering, and only shown to the
  // people who may see every run.
  if(['coordinator','demo'].includes(member.role)) {
    const holders=holdersOf(state);
    view.stock=view.stock.map(lot=>({...lot,holders:holders.get(lot.id)??{}}));
  }
  return {...view, member, directory: directoryView(state, view, member),
    usage: { bytes: Buffer.byteLength(JSON.stringify(state)), limit: 350000 }};
}

export function authorize(state, member, cmd) {
  const {role,actor,scope} = member;
  const p = state.pickups.find(row => row.id === cmd.targetId);
  if (cmd.type === 'expire') throw new DomainError('System action only.',403);
  if (role === 'demo' && cmd.type !== 'invite') return;
  const allowed =
    (role === 'coordinator' && ['pledge','receive-pledge','cancel-pledge','invite','add-request','edit-request','add-stock','edit-stock',
      'return-items','revise-run','decline-plan','free-items','reopen','release','add-shelter','edit-shelter','set-shelter-active',
      'add-volunteer','edit-volunteer','set-volunteer-active','reissue-invite','reassign','import-records','archive-record','restore-record','set-catalog','rename-workspace',
      'correct-receipt','report-incident','update-incident','resolve-incident'].includes(cmd.type)) ||
    (role === 'shelter' && ((cmd.type === 'edit-request' && scope === cmd.targetId) ||
      (cmd.type === 'deliver' && scope === p?.requestId) ||
      (cmd.type === 'report-incident' && scope === p?.requestId && p?.status === 'delivered'))) ||
    (role === 'volunteer' && ((cmd.type === 'edit-volunteer' && cmd.targetId === actor) || ['claim','claim-reopened'].includes(cmd.type) ||
      (p?.owner === actor && ['collect','release','accept-plan','decline-plan','report-incident'].includes(cmd.type))));
  if (!allowed) throw new DomainError('Your invite does not allow this action.',403);
  if (['claim','claim-reopened','collect','edit-request','edit-stock','deliver','reassign'].includes(cmd.type)
      && cmd.planVersion !== state.version && !state.applied.includes(cmd.id))
    throw new DomainError('Workspace changed. Check quantities and try again.',409);
  if (cmd.type === 'add-stock' && cmd.inspected !== true) throw new DomainError('Confirm inspection first.');
  if (['claim','claim-reopened'].includes(cmd.type) && (!cmd.pickupBy || !Number.isInteger(cmd.capacity)))
    throw new DomainError('Enter a pickup time and capacity.');
  if (cmd.type === 'deliver' && !state.applied.includes(cmd.id) && (!p.handoff || cmd.handoff!==p.handoff))
    throw new DomainError('Scan the correct driver QR or enter the matching code.',403);
  if (cmd.type === 'deliver' && !Number.isInteger(cmd.received)) throw new DomainError('Confirm the accepted count.');
}
