// A change of plan, read aloud to a driver who should not be looking at a phone. The browser's own speech: no
// service, no key. Browsers allow sound only after a tap, so it turns on when the driver taps "I've picked them up".
const KEY = 'warmroute-voice';

// What to say, from the proposal's legs. Hindi first: it is what most drivers in the story's city hear best.
export function changeText(language, { shelter, keep, item, second, send, point, back }) {
  if (language === 'hi') {
    return [
      'प्लान बदला है।',
      keep ? `${shelter} को अब ${keep} ${item} चाहिए।` : `${shelter} को अब ये नहीं चाहिए।`,
      send ? `बाकी ${send} ${second} ले जाइए।` : '',
      back ? `बाकी ${back} ${point} वापस लाइए।` : '',
      'गाड़ी रोककर जवाब दीजिए।',
    ].filter(Boolean).join(' ');
  }
  return [
    'The plan has changed.',
    keep ? `${shelter} now needs ${keep} ${item}.` : `${shelter} no longer needs them.`,
    send ? `Take the other ${send} to ${second}.` : '',
    back ? `Bring the other ${back} back to ${point}.` : '',
    'Stop before you answer.',
  ].filter(Boolean).join(' ');
}

// A Hindi voice from India, then any Hindi voice, then English from India, then any English. null: none at all.
export function chooseVoice(voices) {
  const find = (test) => voices.find((voice) => test(voice.lang?.replace('_', '-').toLowerCase() ?? ''));
  const hindi = find((lang) => lang === 'hi-in') ?? find((lang) => lang.startsWith('hi'));
  if (hindi) return { voice: hindi, language: 'hi' };
  const english = find((lang) => lang === 'en-in') ?? find((lang) => lang.startsWith('en'));
  return english ? { voice: english, language: 'en' } : null;
}

export const voiceOn = () => typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'on';
export const setVoice = (on) => localStorage.setItem(KEY, on ? 'on' : 'off');
// Turned on by the driver's first tap, unless they turned it off before.
export const voiceAfterTap = () => { if (localStorage.getItem(KEY) !== 'off') setVoice(true); };
export const canSpeak = () => typeof speechSynthesis !== 'undefined' && !!chooseVoice(speechSynthesis.getVoices());

// Says it once, buzzes where the phone can, and says it once more after 20 s if nobody answered. Returns a cancel.
export function announce(parts, stillWaiting) {
  if (typeof navigator !== 'undefined') navigator.vibrate?.([250, 120, 250]);
  if (typeof speechSynthesis === 'undefined') return () => {};
  const say = () => {
    const chosen = chooseVoice(speechSynthesis.getVoices());
    if (!chosen) return;
    const utterance = new SpeechSynthesisUtterance(changeText(chosen.language, { ...parts, item: chosen.language === 'hi' ? parts.itemHi : parts.item }));
    utterance.voice = chosen.voice;
    utterance.lang = chosen.voice.lang;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  };
  say();
  const again = setTimeout(() => { if (stillWaiting()) say(); }, 20000);
  return () => { clearTimeout(again); speechSynthesis.cancel(); };
}
