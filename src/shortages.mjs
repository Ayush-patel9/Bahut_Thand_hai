// Open demand counts actual receipts. A claimed or en-route load is still outstanding.
export function groupShortages(requests, item, priority) {
  const sites = new Map();
  const missing = [];
  let stale = 0;
  let mapped = 0;
  for (const request of requests) {
    if (request.item !== item || (priority && request.priority !== priority)) continue;
    if (request.stale) {
      stale++;
      continue;
    }
    if (request.outstanding <= 0) continue;
    if (!request.mapPoint) {
      missing.push(request);
      continue;
    }
    const key = request.mapPoint.join(',');
    const site = sites.get(key) ?? {key, point:request.mapPoint, rows:[], total:0};
    site.rows.push(request);
    site.total += request.outstanding;
    mapped += request.outstanding;
    sites.set(key,site);
  }
  return {
    sites: [...sites.values()].sort((a,b)=>b.total-a.total),
    mapped, stale, missing,
    unmapped: missing.reduce((n,r)=>n+r.outstanding,0),
  };
}
