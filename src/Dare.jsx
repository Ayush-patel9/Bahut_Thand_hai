import { useState } from 'react';
import { Dialog } from './ui.jsx';
import { t } from './i18n.mjs';
import { Storm } from './Storm.jsx';

// "Try to make it lose a blanket": the ways a visitor can push on the books, each followed by a tally.
export function Dare({ onClose, go, url }) {
  const [copied, setCopied] = useState(false);
  const [storm, setStorm] = useState(false);
  return (
    <Dialog title={t('Try to make it lose a blanket')} description={t('Every one of these uses the real API. Then press Tally now: the passbook is added up from its first line and compared with the drive.')} onClose={onClose}>
      {storm ? <Storm /> : <ul className="dare">
        <li><button className="btn" type="button" data-testid="storm-open" onClick={() => setStorm(true)}>{t('Send 25 taps for 20 blankets at once')}</button>
          <small>{t('On a fresh copy of the story, so this drive is untouched.')}</small></li>
        <li><button className="btn alt" type="button" onClick={() => { onClose(); go('shelf'); }}>{t('Change any number')}</button>
          <small>{t('Edit what is on the shelf or what a shelter needs, in the middle of a run.')}</small></li>
        <li><button className="btn alt" type="button" onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {})}>{copied ? t('Copied') : t('Open this drive on a second device')}</button>
          <small>{t('Copy the link and press the same button on both at once.')}</small></li>
        <li><button className="btn alt" type="button" onClick={() => { onClose(); go('runs'); }}>{t('Deliver fewer than you carry')}</button>
          <small>{t('Record a delivery with a lower count and watch where the rest goes.')}</small></li>
      </ul>}
    </Dialog>
  );
}
