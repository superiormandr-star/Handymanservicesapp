// Business Manager only. The browser supplies these voices; gender and audio
// quality are not exposed by the Web Speech API, so names are only hints.
const familiarFeminine = /\b(?:female|aria|ava|emma|jenny|michelle|ana|samantha|serena|zira|susan|allison|joanna|salli|karen|victoria|moira|fiona|tessa)\b/i;
const enhanced = /\b(?:natural|neural|enhanced|premium)\b/i;
const googleUS = /^google\s+(?:u\.?s\.?\s+english|english\s*\(united states\))$/i;

function normalizeVoiceLocale(value) {
  if (typeof value !== 'string') return '';
  const locale = value.trim().replaceAll('_','-');
  if (!locale) return '';
  try { return Intl.getCanonicalLocales(locale)[0] || ''; }
  catch { return ''; }
}

function score(voice) {
  const lang = normalizeVoiceLocale(voice.lang);
  const name = typeof voice.name === 'string' ? voice.name.trim() : '';
  const us = /^en-US(?:-|$)/i.test(lang);
  const known = familiarFeminine.test(name) || googleUS.test(name);
  return 100*Number(us) + 45*Number(known) + 20*Number(enhanced.test(name)) +
    2*Number(voice.default === true);
}

export function chooseBusinessVoice(voices, requestedURI='__auto__') {
  if (requestedURI === '') return undefined; // Let the browser use its English default.
  const available = Array.from(voices ?? []).filter(voice =>
    voice && /^en(?:-|$)/i.test(normalizeVoiceLocale(voice.lang)));
  if (requestedURI !== '__auto__') {
    const explicit = available.find(voice => voice.voiceURI === requestedURI);
    if (explicit) return explicit;
  }
  // Keep original order for ties, including opaque Android voice IDs.
  return available.reduce((best,voice) => !best || score(voice) > score(best) ? voice : best,undefined);
}

export function businessVoiceSettings(voice) {
  const lang = normalizeVoiceLocale(voice?.lang);
  return {
    lang: /^en(?:-|$)/i.test(lang) ? lang : 'en-US',
    rate: 0.97,
    pitch: 1
  };
}
