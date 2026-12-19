import { useState, useSyncExternalStore } from 'react';
import { LANGUAGES, getLanguage, setLanguage, subscribe, t } from './i18n.mjs';
import { Select } from './ui.jsx';

// Re-renders the component that calls it whenever the language changes, so the whole tree below it is redrawn.
export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguage, () => 'en');
}

export function LanguageSwitcher() {
  const language = useLanguage();
  const [changed, setChanged] = useState(false);
  const name = LANGUAGES.find((entry) => entry.code === language).name;
  return <div className="language-switcher">
    <Select aria-label={t('Language')} value={language} onChange={(event) => { setLanguage(event.target.value); setChanged(true); }}>
      {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code} lang={entry.code}>{entry.name}</option>)}
    </Select>
    <span className="sr-only" role="status">{changed ? t('Language changed to {language}.', { language: name }) : ''}</span>
  </div>;
}
