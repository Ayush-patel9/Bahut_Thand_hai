import { workspaceView } from '../server/domain.mjs';
import { dateTime, formatNumber, getLanguage, t } from './i18n.mjs';

export function totals(workspace, item) {
  const requests = workspace.requests.filter((r) => r.item === item && !r.stale && !r.overdue);
  const pending = workspace.pickups.filter(
    (p) => p.unaccounted && workspace.stock.some((s) => s.id === p.stockId && s.item === item),
  );
  return {
    gap: requests.reduce((n, r) => n + r.remaining - r.planned, 0),
    ready: requests.reduce((n, r) => n + r.planned, 0),
    help: requests.reduce((n, r) => n + r.needsVolunteer, 0),
    pending: pending.reduce((n, p) => n + p.unaccounted, 0),
  };
}

export function units(item, n) {
  if (getLanguage() !== 'en') return formatNumber(n) + ' ' + t(item).toLowerCase();
  return n + ' ' + (n === 1 ? item.slice(0, -1) : item).toLowerCase();
}

export function draft(workspace, item, point) {
  const { gap, pending } = totals(workspace, item);
  if (!gap) return '';
  return [
    t('Our drive still needs {need}.', { need: units(item, gap) }),
    pending && t('Check {pending} awaiting return first.', { pending: units(item, pending) }),
    point && t('Collection point: {point}.', { point }),
    t('Please confirm with the coordinator before bringing supplies. Checked {time}.', { time: dateTime(workspace.checkedAt, { dateStyle: 'medium', timeStyle: 'medium' }) }),
  ].filter(Boolean).join(' ');
}

export function previewStock(workspace, id, extra) {
  const source = workspace.stock.find((s) => s.id === id);
  if (!source || !Number.isInteger(extra) || extra < 1 || source.quantity + extra > 999) return null;
  const stock = workspace.stock.map((s) => (s === source ? { ...s, quantity: s.quantity + extra } : s));
  return workspaceView({ ...workspace, stock }, workspace.storage, workspace.checkedAt);
}

export function nextTask(workspace, failed) {
  const item = failed.match.request.item;
  const eligible = (r) =>
    r.item === item &&
    (!r.neededBy ||
      r.neededBy <= workspace.checkedAt ||
      Date.parse(r.neededBy) > (Math.floor(Date.parse(workspace.checkedAt) / 60000) + 1) * 60000);
  const pickup = workspace.pickups.find(
    (p) =>
      p.status === 'open' &&
      p.id !== failed.pickup?.id &&
      eligible(workspace.requests.find((r) => r.id === p.requestId)),
  );
  const row =
    pickup ??
    workspace.matches.find(
      (m) =>
        (m.stockId !== failed.match.source.id || m.requestId !== failed.match.request.id) &&
        eligible(workspace.requests.find((r) => r.id === m.requestId)),
    );
  if (!row) return null;
  return {
    kind: 'claim',
    pickup,
    planVersion: workspace.version,
    match: {
      ...row,
      source: workspace.stock.find((s) => s.id === row.stockId),
      request: workspace.requests.find((r) => r.id === row.requestId),
    },
  };
}
