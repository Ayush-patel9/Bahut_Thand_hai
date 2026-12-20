import { t } from './i18n.mjs';

// The sentence for one movement, built from the movement and the names the line kept, never from stored text.
export function sentence(move, line, first) {
  const labels = line.labels ?? {};
  const [fromLane] = move.from.split(':');
  const [toLane] = move.to.split(':');
  const point = labels[`stock:${move.stockId}`]?.name ?? t('the collection point');
  const who = (account) => labels[account]?.volunteer || t('a volunteer');
  const where = (account) => labels[account]?.shelter || t('the shelter');
  const count = move.units;
  const key = `${fromLane}>${toLane}`;
  switch (key) {
    case 'outside>shelf': return first ? t('Opening count at {point}', { point }) : t('More logged at {point}', { point });
    case 'shelf>outside': return t('Count corrected at {point}', { point });
    case 'shelf>held': return t('Promised to {name}, for {shelter}', { name: who(move.to), shelter: where(move.to) });
    case 'held>shelf': return line.kind === 'expire' ? t('Pickup time passed, back on the shelf') : t('Given back by {name}', { name: who(move.from) });
    case 'held>held': return t('Passed to {name}', { name: who(move.to) });
    case 'held>road': return t('Picked up by {name}', { name: who(move.from) });
    case 'held>notfound': return t('Not on the shelf at pickup');
    case 'road>road': return where(move.from) === where(move.to)
      ? t('Plan changed, {count} still for {shelter}', { count, shelter: where(move.to) })
      : t('Plan changed, {count} now for {shelter}', { count, shelter: where(move.to) });
    case 'road>back': return t('Plan changed, {count} coming back', { count });
    case 'road>shelter': return t('{shelter} confirmed {count}', { shelter: where(move.to), count });
    case 'road>missing': return t('{count} short at {shelter}', { count, shelter: where(move.from) });
    case 'missing>shelter': return t('{shelter} confirmed {count} more', { shelter: where(move.to), count });
    case 'missing>shelf':
    case 'notfound>shelf':
    case 'back>shelf': return t('Back on the shelf at {point}', { point });
    case 'missing>lost':
    case 'back>lost': return t('Written off');
    case 'shelter>missing': return t('Receipt corrected at {shelter}', { shelter: where(move.from) });
    default:
      if (fromLane === 'outside') return t('Brought forward: {count}, {holder}', { count, holder: holderName(move.to, labels, point) });
      return t('{count} moved: {from} → {to}', { count, from: holderName(move.from, labels, point), to: holderName(move.to, labels, point) });
  }
}

export function holderName(account, labels, point) {
  const [lane] = account.split(':');
  const label = labels[account] ?? {};
  switch (lane) {
    case 'shelf': return t('the shelf at {point}', { point });
    case 'held': return t('promised to {name}', { name: label.volunteer || t('a volunteer') });
    case 'road': return t('with {name}', { name: label.volunteer || t('a volunteer') });
    case 'back': return t('coming back with {name}', { name: label.volunteer || t('a volunteer') });
    case 'shelter': return label.shelter || t('the shelter');
    case 'missing': return t('short, reason not yet given');
    case 'notfound': return t('Not found at pickup');
    case 'lost': return t('damaged or lost');
    case 'outside': return t('outside the drive');
    default: return account;
  }
}

// Rows for one lot, oldest first, each with the shelf balance after it.
export function passbookRows(lines, stockId) {
  const rows = [];
  let shelf = 0;
  lines.forEach((line, index) => {
    const moves = [...(line.opening ?? []), ...(line.moves ?? [])].filter((move) => move.stockId === stockId);
    if (!moves.length) {
      rows.push({ key: `${line.version}`, line, moves: [], text: line.problem ? t('This line could not be built') : t('Nothing moved'), units: 0, shelf, quiet: true });
      return;
    }
    moves.forEach((move, part) => {
      if (move.to === 'shelf') shelf += move.units;
      if (move.from === 'shelf') shelf -= move.units;
      rows.push({ key: `${line.version}.${part}`, line, moves: [move], text: sentence(move, line, index === 0 || Boolean(line.opening)), units: move.units, shelf, quiet: false });
    });
  });
  return rows;
}
