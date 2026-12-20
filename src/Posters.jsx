import { useEffect, useState } from 'react';
import { t } from './i18n.mjs';

// Only shared demo drives offer posters. A collection poster can circulate in public.
// A receiving poster belongs at the door with the people who may edit this drive.
export function Posters({ id, workspace, go }) {
  const [chosen, setChosen] = useState('');
  const [result, setResult] = useState(null);
  const points = [...new Map(workspace.stock.filter(s => !s.archived)
    .map(s => [JSON.stringify([s.name, s.area]), s])).values()];
  const places = [...points.map(s => ({ ...s, kind: 'stock' })),
    ...workspace.requests.filter(r => !r.archived).map(r => ({ ...r, kind: 'receive' }))];
  const place = places.find(p => p.id === chosen) ?? places[0];
  const receive = place?.kind === 'receive';
  const url = receive ? location.origin + '/#workspace=' + encodeURIComponent(id) + '&receive=' + encodeURIComponent(place.id)
    : location.origin + '/?new=story';
  useEffect(() => {
    let active = true;
    import('qrcode').then(({ default: qr }) => qr.toDataURL(url, { width: 660, margin: 4 }))
      .then(image => { if (active) setResult({ url, image }); })
      .catch(() => { if (active) setResult({ url, error: true }); });
    return () => { active = false; };
  }, [url]);
  const qr = result?.url === url ? result : null;
  return <section className="poster-page">
    <div className="poster-controls">
      <h1>{t('Print a poster')}</h1>
      {!place ? <button type="button" className="btn" onClick={() => go('shelf')}>{t('Stock')}</button> : <>
        <label>{t('Choose a location')}
          <select value={place.id} onChange={e => setChosen(e.target.value)}>
            {places.map(p => <option key={p.id} value={p.id}>
              {p.kind === 'receive' ? t('Shelter') : t('Collection point')} · {p.name} · {p.area}{p.kind === 'receive' ? ' · ' + t(p.item) : ''}
            </option>)}
          </select>
        </label>
        {qr?.error && <p role="alert">{t('Could not create the QR code. Try again.')}</p>}
        <button type="button" className="btn" disabled={!qr?.image} onClick={() => window.print()}>{t('Print')}</button>
      </>}
    </div>
    {place && <article className="poster">
      <strong>WarmRoute</strong>
      <h2>{place.name}</h2>
      <p>{place.area}{receive && ' · ' + t(place.item)}</p>
      {qr?.image && <img width="330" height="330" alt={t('Scan this QR code')} src={qr.image} />}
      <h3>{receive ? t('Scan when supplies arrive') : t('Scan to try the blanket story')}</h3>
      {receive && <p>{t('Keep at the receiving desk. Anyone who scans can edit this drive.')}</p>}
      {['localhost','127.0.0.1'].includes(location.hostname) && <p>{t('Local preview. This code only works on this computer.')}</p>}
    </article>}
  </section>;
}
