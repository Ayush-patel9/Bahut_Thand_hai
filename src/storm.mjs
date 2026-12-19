// 25 taps for 20 blankets, without the screen: one claim each, and how its answer is counted. The server applies an
// action ID once, so sending the same claim again after "busy" or silence can never promise a blanket twice.
export const TAPS = 25;
export const RETRY_STATUSES = [409, 429, 500, 502, 503, 504];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 'yes': promised. 'no': the server read the drive and said none were left. 'unsent': no answer that says either,
// so it is never reported as a refusal.
export async function tap(driveId, body, { fetch: send = globalThis.fetch, wait = pause, attempts = 7 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await wait(100 + Math.random() * 700);
    let response;
    try {
      response = await send(`/api/workspaces/${driveId}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    } catch { continue; }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return 'yes';
    if (response.status === 409 && !data.retry) return 'no';
    if (!RETRY_STATUSES.includes(response.status)) return 'unsent';
  }
  return 'unsent';
}

export function claimsFor(stockId, requestId, pickupBy, makeId = () => crypto.randomUUID()) {
  return Array.from({ length: TAPS }, (_, i) => ({ id: makeId(), type: 'claim', stockId, requestId, quantity: 1, volunteer: `Volunteer ${i + 1}`, pickupBy }));
}

export function summarise(answers) {
  return { accepted: answers.filter((a) => a === 'yes').length, refused: answers.filter((a) => a === 'no').length, unsent: answers.filter((a) => a === 'unsent').length };
}
