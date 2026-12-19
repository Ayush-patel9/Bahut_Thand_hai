import test from 'node:test';
import assert from 'node:assert/strict';
import { changeText, chooseVoice } from '../src/voice.mjs';

const story = { shelter: 'Seva Community Home', keep: 12, item: 'blankets', second: 'Asha Night Shelter', send: 8, point: 'Hostel Gate' };

test('the change is read with the numbers and names filled in', () => {
  assert.equal(changeText('en', story), 'The plan has changed. Seva Community Home now needs 12 blankets. Take the other 8 to Asha Night Shelter. Stop before you answer.');
  assert.equal(changeText('hi', { ...story, item: 'कंबल' }), 'प्लान बदला है। Seva Community Home को अब 12 कंबल चाहिए। बाकी 8 Asha Night Shelter ले जाइए। गाड़ी रोककर जवाब दीजिए।');
  assert.equal(changeText('en', { ...story, send: undefined, second: undefined, back: 8 }),
    'The plan has changed. Seva Community Home now needs 12 blankets. Bring the other 8 back to Hostel Gate. Stop before you answer.');
  assert.equal(changeText('en', { shelter: 'Seva Community Home', keep: 0, back: 20, point: 'Hostel Gate' }),
    'The plan has changed. Seva Community Home no longer needs them. Bring the other 20 back to Hostel Gate. Stop before you answer.');
  assert.doesNotMatch(changeText('hi', story), /undefined|null/);
});

test('the voice: Hindi from India, then any Hindi, then English from India, then any English, else none', () => {
  const voice = (lang, name = lang) => ({ lang, name });
  assert.deepEqual(chooseVoice([voice('en-US'), voice('hi_IN', 'Lekha'), voice('hi', 'other')]), { voice: voice('hi_IN', 'Lekha'), language: 'hi' });
  assert.equal(chooseVoice([voice('en-IN'), voice('hi')]).language, 'hi');
  assert.deepEqual(chooseVoice([voice('en-GB'), voice('en-IN', 'Rishi')]), { voice: voice('en-IN', 'Rishi'), language: 'en' });
  assert.equal(chooseVoice([voice('fr-FR'), voice('en-GB')]).voice.lang, 'en-GB');
  assert.equal(chooseVoice([voice('fr-FR')]), null);
  assert.equal(chooseVoice([]), null);
});
