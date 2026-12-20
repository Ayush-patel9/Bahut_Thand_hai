import { formatNumber, getLanguage, t } from './i18n.mjs';

// Turns one lot's holders into the rows the statement shows, in the order a blanket travels.
const ORDER = ['shelf', 'held', 'road', 'back', 'shelter', 'missing', 'notfound', 'lost'];

export function statementRows({ lot, holders, pickups, requests }) {
  const pickup = (id) => pickups.find((p) => p.id === id);
  const shelter = (id) => requests.find((r) => r.id === id)?.name ?? t('the shelter');
  const rows = Object.entries(holders).map(([account, units]) => {
    const lane = account.split(':')[0];
    const id = account.slice(lane.length + 1);
    const p = pickup(id);
    const person = p?.volunteer || t('the last volunteer');
    const [who, note] = {
      shelf: () => [lot.name, t('On the shelf')],
      held: () => (p?.status === 'open'
        ? [t('Waiting for a volunteer'), t('Kept for {shelter}', { shelter: shelter(p?.requestId) })]
        : [t('Promised to {name}', { name: person }), t('For {shelter}', { shelter: shelter(p?.requestId) })]),
      road: () => [t('With {name}', { name: person }), t('On the way to {shelter}', { shelter: shelter(p?.requestId) })],
      back: () => [t('With {name}', { name: person }), t('Coming back to {point}', { point: lot.name })],
      shelter: () => [shelter(id), t('Confirmed on arrival')],
      missing: () => [p?.receiptCondition === 'Damaged' ? t('Damaged') : t('Short, reason not yet given'), t('Last with {name}', { name: person })],
      notfound: () => [t('Not found at pickup'), t('Logged at {point}, not on the shelf', { point: lot.name })],
      lost: () => [t('Damaged or lost'), t('Written off with a reason')],
    }[lane]?.() ?? [account, ''];
    return { account, lane, who, note, units };
  });
  if (!rows.some((r) => r.lane === 'shelf')) rows.push({ account: 'shelf', lane: 'shelf', who: lot.name, note: t('Nothing left on the shelf'), units: 0 });
  return rows.sort((a, b) => ORDER.indexOf(a.lane) - ORDER.indexOf(b.lane) || (a.account < b.account ? -1 : 1));
}

// The lot with the most units away from the shelf comes first; ties by name.
export function busiestLots(stock) {
  const away = (lot) => Object.entries(lot.holders ?? {}).reduce((sum, [account, units]) => sum + (account === 'shelf' ? 0 : units), 0);
  return stock.filter((lot) => !lot.archived && lot.holders)
    .sort((a, b) => away(b) - away(a) || b.quantity - a.quantity || a.name.localeCompare(b.name) || a.item.localeCompare(b.item));
}

// The statement as sentences, for the live region: "12 blankets confirmed at Seva. 8 still with Priya."
export function statementSentence(lot, rows) {
  // "1 blanket", not "1 blankets". Hindi and Bengali use the same word for one and many.
  const amount = (n) => getLanguage() === 'en' && n === 1 ? `1 ${lot.item.slice(0, -1).toLowerCase()}` : `${formatNumber(n)} ${t(lot.item).toLowerCase()}`;
  return rows.filter((row) => row.units).map((row) => t('{amount}: {who}, {note}.', { amount: amount(row.units), who: row.who, note: row.note.charAt(0).toLowerCase() + row.note.slice(1) })).join(' ');
}
