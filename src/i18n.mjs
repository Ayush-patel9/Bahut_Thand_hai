// One small translation layer for the whole app. Sentences are written once, in English, at the place they are
// used: t('Pickups'), t('{count} units for {name}', {count, name}). The Hindi and Bengali dictionaries map the
// same English sentence to its translation, and anything missing falls back to English, so a gap never blanks
// the screen. scripts/i18n-checks.mjs fails the build when a sentence has no translation.
//
// Names and other text people type are always passed in as {values} and are never translated. Numbers passed as
// values are written with the reader's digits and grouping.
import hi from './locales/hi.mjs';
import bn from './locales/bn.mjs';

export const LANGUAGES = [
  { code: 'en', name: 'English', tag: 'en-IN' },
  { code: 'hi', name: 'हिन्दी', tag: 'hi-IN' },
  { code: 'bn', name: 'বাংলা', tag: 'bn-IN' },
];
export const STORAGE_KEY = 'warmroute-language';
const dictionaries = { hi, bn };
const patterns = {};
const listeners = new Set();
let current = 'en';

// Only a browser has a saved choice or a language preference; servers and tests always start in English.
const browser = typeof window !== 'undefined';

function storage() {
  try { return browser ? globalThis.localStorage ?? null : null; } catch { return null; }
}

export function normaliseLanguage(code) {
  const base = String(code ?? '').toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.some((language) => language.code === base) ? base : null;
}

// Saved choice first (the old Dispatch-only key still counts), then the browser's language, then English.
export function detectLanguage() {
  const saved = storage();
  return normaliseLanguage(saved?.getItem(STORAGE_KEY)) ?? normaliseLanguage(saved?.getItem('field-lang'))
    ?? (browser ? normaliseLanguage(globalThis.navigator?.languages?.find((tag) => normaliseLanguage(tag))) : null) ?? 'en';
}

export function getLanguage() { return current; }
export function localeTag(code = current) { return LANGUAGES.find((language) => language.code === code).tag; }

export function setLanguage(code, { save = true } = {}) {
  const next = normaliseLanguage(code) ?? 'en';
  current = next;
  if (save) { try { storage()?.setItem(STORAGE_KEY, next); storage()?.setItem('field-lang', next); } catch { /* private mode */ } }
  if (globalThis.document) {
    document.documentElement.lang = next;
    document.documentElement.dataset.language = next;
  }
  for (const listener of listeners) listener(next);
  return next;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function formatNumber(value, options) {
  return Number.isFinite(value) ? new Intl.NumberFormat(localeTag(), options).format(value) : String(value);
}

function fill(text, values) {
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (!Object.hasOwn(values, name)) return whole;
    const value = values[name];
    return typeof value === 'number' ? formatNumber(value) : String(value ?? '');
  });
}

export function t(key, values) {
  return fill(dictionaries[current]?.[key] ?? key, values);
}

// Marks a sentence for translation where it is declared (menus, tables of labels); show it later with t(label).
export const msg = (text) => text;

// Chooses the singular or plural sentence for a count. {count} is filled in with the reader's digits.
export function tn(count, one, other, values) {
  return t(count === 1 ? one : other, { count, ...values });
}

// Translates a sentence in a given language without touching the screen (used by tests and by the server).
export function translate(language, key, values) {
  return fill(dictionaries[normaliseLanguage(language)]?.[key] ?? key, values);
}

export function hasTranslation(language, key) {
  return language === 'en' || Object.hasOwn(dictionaries[language] ?? {}, key);
}

function escape(text) {
  return text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function compile(language) {
  const dictionary = dictionaries[language] ?? {};
  return Object.keys(dictionary).filter((key) => key.includes('{')).map((key) => {
    const names = [];
    const source = escape(key).replace(/\{(\w+)\}/g, (_, name) => { names.push(name); return '(.+?)'; });
    return { key, names, expression: new RegExp(`^${source}$`, 's') };
  }).sort((a, b) => b.key.length - a.key.length);
}

// Messages written by the server ("Seva Kendra needs 12 more blankets") arrive as finished English text.
// Whole sentences are looked up directly; sentences with a name or number are matched against the same
// {placeholder} sentences and the original name or number is carried across unchanged.
// Item, priority, size, kind and role words inside a server sentence ("8 jackets", "urgent") are looked up too,
// in their written case or capitalised. Names of people, shelters and requests are never touched.
const WORD_PLACEHOLDERS = new Set(['item', 'kind', 'priority', 'role', 'size', 'condition', 'transport', 'status']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function lookup(dictionary, value) {
  if (Object.hasOwn(dictionary, value)) return dictionary[value];
  const capital = value.charAt(0).toUpperCase() + value.slice(1);
  return Object.hasOwn(dictionary, capital) ? dictionary[capital] : null;
}
// Alerts are written by the server in English: "20 blankets" and "20 Dec, 6:00 pm IST". Both are rewritten in
// the reader's language; a value that does not have that exact shape is shown as it came.
function units(dictionary, language, value) {
  const match = /^(\d+) (.+)$/.exec(value);
  const item = match && lookup(dictionary, match[2]);
  if (!item) return value;
  const count = new Intl.NumberFormat(localeTag(language)).format(Number(match[1]));
  return language === 'bn' ? `${count}টি ${item}` : `${count} ${item}`;
}
function indiaTime(language, value) {
  const match = /^(\d{1,2}) ([A-Z][a-z]{2}), (\d{1,2}):(\d{2}) (am|pm) IST$/.exec(value);
  const month = match ? MONTHS.indexOf(match[2]) : -1;
  if (month < 0) return value;
  const hour = (Number(match[3]) % 12) + (match[5] === 'pm' ? 12 : 0);
  // The year is not in the text, so take the one that puts the time nearest to now.
  const year = new Date().getUTCFullYear();
  const at = [year - 1, year, year + 1].map((y) => Date.UTC(y, month, Number(match[1]), hour, Number(match[4])) - 330 * 60000)
    .sort((a, b) => Math.abs(a - Date.now()) - Math.abs(b - Date.now()))[0];
  const format = new Intl.DateTimeFormat(localeTag(language), { ...clock(language), timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return `${format.format(new Date(at))} IST`;
}
function word(dictionary, name, value, language) {
  if (name === 'unitsOf' || name === 'units') return units(dictionary, language, value);
  if (name === 'when') return indiaTime(language, value);
  if (!WORD_PLACEHOLDERS.has(name)) return value;
  return lookup(dictionary, value) ?? value;
}

export function tm(message, language = current) {
  if (typeof message !== 'string' || !message || language === 'en') return message;
  const dictionary = dictionaries[language];
  if (!dictionary) return message;
  if (Object.hasOwn(dictionary, message)) return dictionary[message];
  patterns[language] ??= compile(language);
  for (const { key, names, expression } of patterns[language]) {
    const match = expression.exec(message);
    if (match) {
      return dictionary[key].replace(/\{(\w+)\}/g, (whole, name) => {
        const at = names.indexOf(name);
        return at < 0 ? whole : word(dictionary, name, match[at + 1], language);
      });
    }
  }
  return message;
}

// Dates keep whatever time zone the caller asks for (the browser's own unless one is given) and use the
// reader's language for month names, digits and order.
// Use a 24-hour clock where the locale would otherwise insert Latin am/pm.
const clock = language => language === 'en' ? {} : { hourCycle: 'h23' };
export function dateTime(at, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  const date = at instanceof Date ? at : new Date(at);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(localeTag(), { ...clock(current), ...options }).format(date);
}

export function dictionaryFor(language) {
  return dictionaries[language] ?? {};
}

setLanguage(detectLanguage(), { save: false });
