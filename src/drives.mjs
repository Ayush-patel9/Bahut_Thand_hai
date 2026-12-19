import { t } from './i18n.mjs';
// The drives this browser has opened, so an authorised person can move between them. Only labels are kept here.
// Access keys stay in sessionStorage, so a drive can be re-entered without its link only while its key is still held.
const KEY = 'warmroute-drives';
const MAX = 12;

export function knownDrives() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch { return []; }
}

export function rememberDrive(id, workspace) {
  const entry = { id, title: workspace.title ?? null, mode: workspace.mode, role: workspace.member?.role ?? null, at: Date.now() };
  localStorage.setItem(KEY, JSON.stringify([entry, ...knownDrives().filter((drive) => drive.id !== id)].slice(0, MAX)));
}

export function forgetDrive(id) {
  localStorage.setItem(KEY, JSON.stringify(knownDrives().filter((drive) => drive.id !== id)));
  sessionStorage.removeItem('access-' + id);
  sessionStorage.removeItem('snapshot-' + id);
  sessionStorage.removeItem('pending-' + id);
}

// A private drive can be opened again only while this tab still holds its key. Demo drives need none.
export const canOpen = (drive) => drive.mode === 'demo' || Boolean(sessionStorage.getItem('access-' + drive.id));
export const driveLabel = (drive) => drive.title || t(drive.mode === 'demo' ? 'Demo drive {id}' : 'Private drive {id}', { id: drive.id.slice(0, 6) });
