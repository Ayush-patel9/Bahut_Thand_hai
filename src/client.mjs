// Small JSON reader for routes that do not return a workspace (the passbook). Same access key as every other call.
export async function getJson(path) {
  const id = path.split('/')[3];
  const key = id && sessionStorage.getItem('access-' + id);
  const response = await fetch(path, { signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'WarmRoute could not connect. Try again in a moment.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export const ledgerPath = (id) => `/api/workspaces/${encodeURIComponent(id)}/ledger`;

// A name is asked once per drive and remembered on this device.
export const savedName = (id) => localStorage.getItem('warmroute-name-' + id) ?? '';
export const saveName = (id, name) => localStorage.setItem('warmroute-name-' + id, name);
