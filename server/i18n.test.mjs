import test from 'node:test';
import assert from 'node:assert/strict';
import { clientSentences, serverSentences, fixedSentences, enumSentences } from '../scripts/i18n-extract.mjs';
import hi from '../src/locales/hi.mjs';
import bn from '../src/locales/bn.mjs';
import {
  LANGUAGES, t, tn, tm, msg, translate, hasTranslation, setLanguage, getLanguage, normaliseLanguage, formatNumber, dateTime,
} from '../src/i18n.mjs';

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
const dictionaries = { hi, bn };

test('every sentence the app can show has a Hindi and a Bengali translation', async () => {
  const { found, problems } = clientSentences();
  assert.deepEqual(problems, [], 'translate(`...${x}`) cannot be extracted; use {placeholders}');
  const sentences = new Set([...found.keys(), ...serverSentences().keys(), ...fixedSentences(), ...await enumSentences()]);
  assert.ok(sentences.size > 1000, `expected the whole app to be covered, found ${sentences.size}`);
  for (const [code, dictionary] of Object.entries(dictionaries)) {
    const missing = [...sentences].filter((key) => !Object.hasOwn(dictionary, key));
    assert.deepEqual(missing, [], `${code} is missing ${missing.length} sentences`);
  }
});

test('translations keep every placeholder and use the right script', () => {
  const scripts = { hi: /[\u0900-\u097F]/, bn: /[\u0980-\u09FF]/ };
  const foreign = { hi: /[\u0980-\u09FF]/, bn: /[\u0900-\u0963\u0966-\u097F]/ };
  for (const [code, dictionary] of Object.entries(dictionaries)) {
    for (const [key, value] of Object.entries(dictionary)) {
      assert.equal(placeholders(value), placeholders(key), `${code}: placeholders differ for "${key}"`);
      assert.ok(typeof value === 'string' && value.trim(), `${code}: empty translation for "${key}"`);
      assert.ok(!foreign[code].test(value), `${code}: wrong script in "${key}"`);
      if (/[A-Za-z]{4}/.test(key) && !/^[A-Za-z0-9 ./·–—%+()-]*$/.test(value)) assert.ok(scripts[code].test(value), `${code}: "${key}" is not translated`);
    }
  }
});

test('the English text is used when a language has no entry, and tests start in English', () => {
  assert.equal(getLanguage(), 'en');
  assert.equal(t('Pickups'), 'Pickups');
  assert.equal(t('Not a sentence we know'), 'Not a sentence we know');
  assert.equal(translate('hi', 'Not a sentence we know'), 'Not a sentence we know');
  assert.equal(hasTranslation('hi', 'Cancel'), true);
  assert.equal(hasTranslation('bn', 'Not a sentence we know'), false);
  assert.equal(msg('Cancel'), 'Cancel');
});

test('language codes are normalised and the switcher lists three languages', () => {
  assert.deepEqual(LANGUAGES.map((language) => language.code), ['en', 'hi', 'bn']);
  assert.equal(normaliseLanguage('hi-IN'), 'hi');
  assert.equal(normaliseLanguage('BN_bd'), 'bn');
  assert.equal(normaliseLanguage('fr'), null);
  assert.equal(setLanguage('de', { save: false }), 'en');
});

test('values are inserted unchanged and numbers use the reader’s digits', () => {
  try {
    assert.equal(translate('hi', '{count} min ago', { count: 5 }), '5 मिनट पहले');
  } finally { setLanguage('en', { save: false }); }
  setLanguage('bn', { save: false });
  try {
    assert.equal(t('{count} min ago', { count: 12 }), '১২ মিনিট আগে');
    assert.equal(formatNumber(1234567), '১২,৩৪,৫৬৭');
    assert.equal(t('{name} · {area} · {quantity} logged · #{number}', { name: 'Aditi', area: 'Rohini', quantity: 3, number: 7 }), 'Aditi · Rohini · ৩টি নথিভুক্ত · #৭');
  } finally { setLanguage('en', { save: false }); }
  setLanguage('hi', { save: false });
  try {
    assert.equal(t('Claim {quantity} {item} for {name}', { quantity: 8, item: t('Jackets'), name: 'Umeed Transit Home' }), 'Umeed Transit Home के लिए 8 जैकेट का दावा करें');
    assert.equal(formatNumber(1234567), '12,34,567');
  } finally { setLanguage('en', { save: false }); }
});

test('plurals pick the singular or plural sentence for the count', () => {
  assert.equal(tn(1, '{count} entry', '{count} entries'), '1 entry');
  assert.equal(tn(3, '{count} entry', '{count} entries'), '3 entries');
  setLanguage('hi', { save: false });
  try {
    assert.equal(tn(1, '{count} entry', '{count} entries'), '1 प्रविष्टि');
    assert.equal(tn(3, '{count} entry', '{count} entries'), '3 प्रविष्टियाँ');
  } finally { setLanguage('en', { save: false }); }
});

test('server sentences are translated, with names and numbers carried across unchanged', () => {
  setLanguage('hi', { save: false });
  try {
    assert.equal(tm('Cancelled pending pledge at Seva Kendra.'), 'Seva Kendra पर लंबित वादा रद्द किया गया।');
    assert.equal(tm('Aarav claimed 8 jackets for Umeed Transit Home.'), 'Aarav ने Umeed Transit Home के लिए 8 जैकेट का दावा किया।');
    assert.equal(tm('Quantity must be a whole number from 1 to 999.'), 'मात्रा 1 से 999 के बीच पूर्ण संख्या होनी चाहिए।');
    assert.equal(tm('Something nobody translated.'), 'Something nobody translated.');
    assert.equal(tm('Kabir’s jackets').includes('Kabir'), true);
  } finally { setLanguage('en', { save: false }); }
  setLanguage('bn', { save: false });
  try {
    assert.equal(tm('Pledged 5 Sweaters at Dwarka Shelter. Awaiting inspection.'), 'Dwarka Shelter-এ 5টি সোয়েটার-এর প্রতিশ্রুতি দেওয়া হয়েছে। পরিদর্শনের অপেক্ষায়।');
    assert.equal(tm('Priority must be Urgent, High or Normal.'), 'অগ্রাধিকার জরুরি, উচ্চ বা সাধারণ হতে হবে।');
  } finally { setLanguage('en', { save: false }); }
  assert.equal(tm('Cancelled pending pledge at Seva Kendra.'), 'Cancelled pending pledge at Seva Kendra.');
});

test('dates follow the reader’s language and the time zone the caller asks for', () => {
  const at = '2026-12-19T12:30:00.000Z';
  const options = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' };
  assert.match(dateTime(at, options), /19 Dec 2026/);
  setLanguage('hi', { save: false });
  try { assert.match(dateTime(at, options), /दिस/); } finally { setLanguage('en', { save: false }); }
  setLanguage('bn', { save: false });
  try { assert.match(dateTime(at, options), /ডিসেম্বর|ডিসে/); assert.match(dateTime(at, options), /[০-৯]/); } finally { setLanguage('en', { save: false }); }
  assert.equal(dateTime('not a date'), '');
});

test('alerts are translated, including the item count and the India time inside them', async () => {
  const { when } = await import('./notifications.mjs');
  const at = new Date(Date.now() + 3 * 3600_000).toISOString();
  const english = `You now have 20 blankets for Seva Community Home. Collect it by ${when(at)}.`;
  const hindi = tm(english, 'hi');
  assert.match(hindi, /^अब आपके पास Seva Community Home के लिए 20 कंबल हैं। .+ IST तक उठाएँ।$/);
  assert.ok(!/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(hindi), `month left in English: ${hindi}`);
  const bengali = tm(english, 'bn');
  assert.match(bengali, /^এখন আপনার কাছে Seva Community Home-এর জন্য ২০টি কম্বল আছে।/);
  // A value that is not "<count> <known item>" or an India time is left exactly as written.
  assert.equal(tm('Pickup time changed', 'hi'), 'पिकअप का समय बदला');
  assert.match(tm('Asha collected 3 mystery boxes for Seva.', 'hi'), /3 mystery boxes/);
  assert.equal(tm('Failed to fetch', 'bn'), 'সংযোগ করা যায়নি। আপনার নেটওয়ার্ক দেখুন।');
});

test('Hindi and Bengali clocks distinguish midnight from noon without Latin day periods', () => {
  try {
    for (const [language, midnight, noon] of [['hi', '00:05','12:05'], ['bn','০০:০৫','১২:০৫']]) {
      setLanguage(language, { save: false });
      const opts = { timeStyle: 'short', timeZone: 'Asia/Kolkata' };
      assert.equal(dateTime('2026-12-19T18:35:00Z', opts), midnight);
      assert.equal(dateTime('2026-12-20T06:35:00Z', opts), noon);
    }
  } finally { setLanguage('en', { save: false }); }
});
