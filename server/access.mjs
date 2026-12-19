import { createHash } from 'node:crypto';
import { DomainError, workspaceView } from './domain.mjs';

export const digest = key => createHash('sha256').update(key).digest('hex');

export function identify(state, authorization) {
  if (!state.access) return {role:'demo', actor:'demo'};
  const key = authorization?.startsWith('Bearer ') && authorization.slice(7);
  const member = key && state.access.find(a => a.hash === digest(key));
  if (!member || (member.until && member.until<=Date.now())) throw new DomainError('Open your private invitation link to continue.',403);
  const {role,actor,scope} = member;
  return {role,actor,scope,passkey:Boolean(member.credential)};
}

export function present(state, storage, member) {
  const view=workspaceView(state,storage);
  for(const p of view.pickups) if(member.role!=='volunteer' || p.owner!==member.actor) delete p.handoff;
  return {...view, member};
}

export function authorize(state, member, cmd) {
  const {role,actor,scope} = member;
  const p = state.pickups.find(row => row.id === cmd.targetId);
  if (cmd.type === 'expire') throw new DomainError('System action only.',403);
  if (role === 'demo' && cmd.type !== 'invite') return;
  const allowed =
    (role === 'coordinator' && ['pledge','receive-pledge','cancel-pledge','invite','add-request','edit-request','add-stock','edit-stock',
      'return-items','revise-run','decline-plan','free-items','reopen','release'].includes(cmd.type)) ||
    (role === 'shelter' && ((cmd.type === 'edit-request' && scope === cmd.targetId) ||
      (cmd.type === 'deliver' && scope === p?.requestId))) ||
    (role === 'volunteer' && (['claim','claim-reopened'].includes(cmd.type) ||
      (p?.owner === actor && ['collect','release','accept-plan','decline-plan'].includes(cmd.type))));
  if (!allowed) throw new DomainError('Your invite does not allow this action.',403);
  if (['claim','claim-reopened','collect','edit-request','edit-stock','deliver'].includes(cmd.type)
      && cmd.planVersion !== state.version && !state.applied.includes(cmd.id))
    throw new DomainError('Workspace changed. Check quantities and try again.',409);
  if (cmd.type === 'add-stock' && cmd.inspected !== true) throw new DomainError('Confirm inspection first.');
  if (['claim','claim-reopened'].includes(cmd.type) && (!cmd.pickupBy || !Number.isInteger(cmd.capacity)))
    throw new DomainError('Enter a pickup time and capacity.');
  if (cmd.type === 'deliver' && !state.applied.includes(cmd.id) && (!p.handoff || cmd.handoff!==p.handoff))
    throw new DomainError('Scan the correct driver QR or enter the matching code.',403);
  if (cmd.type === 'deliver' && !Number.isInteger(cmd.received)) throw new DomainError('Confirm the accepted count.');
}
