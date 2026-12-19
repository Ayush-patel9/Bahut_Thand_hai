import { useLayoutEffect, useRef } from 'react';
import { reassignTiles } from './tiles.mjs';
import { formatNumber, t } from './i18n.mjs';

const DRAWN_LIMIT = 60; // above this, one proportional bar per row

// Where every unit of one lot is right now. One drawn blanket per real one, in rows of ten, sliding from holder to
// holder when the drive changes. The drawing is hidden from screen readers: the rows carry the words and numbers.
export function Statement({ title, subtitle, logged, rows, footer, headingLevel = 2 }) {
  const root = useRef(null);
  const last = useRef({ tiles: [], at: new Map() });
  const drawn = logged <= DRAWN_LIMIT;
  const tiles = drawn ? reassignTiles(last.current.tiles, rows.filter((r) => r.units).map((r) => [r.account, r.units])) : [];
  const counted = rows.reduce((sum, r) => sum + r.units, 0);
  const Heading = `h${headingLevel}`;

  useLayoutEffect(() => {
    const home = root.current.getBoundingClientRect();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const at = new Map();
    for (const tile of root.current.querySelectorAll('.tile')) {
      for (const running of tile.getAnimations?.() ?? []) running.cancel();
      const box = tile.getBoundingClientRect();
      const now = { x: box.left - home.left, y: box.top - home.top };
      const was = last.current.at.get(tile.dataset.i);
      at.set(tile.dataset.i, now);
      if (still || !was || (was.x === now.x && was.y === now.y) || !tile.animate) continue;
      tile.animate(
        [{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px)` }, { transform: 'none' }],
        { duration: 520, delay: (Number(tile.dataset.i) % 20) * 14, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' },
      );
    }
    last.current = { tiles, at };
  });

  return (
    <section className="st" ref={root} aria-labelledby="statement-title" data-testid="statement">
      <Heading id="statement-title">{title}</Heading>
      <p className="st-sub">{subtitle}</p>
      <ul className="st-rows">
        {rows.map((r) => (
          <li className="st-row" key={r.account} data-empty={r.units ? undefined : ''} data-lane={r.lane}>
            <div className="st-who">{r.who}<small>{r.note}</small></div>
            <div className="st-tiles" aria-hidden="true">
              {drawn
                ? tiles.map((account, i) => account === r.account && <i className="tile" key={i} data-i={i} data-lane={r.lane} />)
                : r.units > 0 && <span className="st-bar" data-lane={r.lane} style={{ '--w': `${(100 * r.units) / Math.max(1, logged)}%` }} />}
            </div>
            <div className="st-n">{formatNumber(r.units)}</div>
          </li>
        ))}
      </ul>
      <div className="st-total"><span>{t('Accounted for')}</span><b data-testid="statement-total">{t('{counted} of {logged}', { counted, logged })}</b></div>
      <div className="st-foot">{footer}</div>
    </section>
  );
}
