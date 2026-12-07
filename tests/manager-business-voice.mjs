import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseBusinessVoice, businessVoiceSettings } from '../public/manager-business-voice.js';

const voice = (name,lang,extra={}) => ({name,lang,voiceURI:name,...extra});

test('Business auto prefers a known natural U.S. English voice over device order', () => {
  const voices = [
    voice('Google UK English Female','en-GB',{default:true}),
    voice('Microsoft Guy Online (Natural)','en-US'),
    voice('Google US English','en_US'),
    voice('Microsoft Aria Online (Natural)','en-US')
  ];
  assert.equal(chooseBusinessVoice(voices),voices[3]);
  assert.equal(chooseBusinessVoice(voices.slice(0,3)),voices[2]);
});

test('Business keeps valid explicit picks and ignores stale non-English picks', () => {
  const foreign = voice('Deutsch','de-DE');
  const uk = voice('Google UK English Female','en_GB');
  const us = voice('English United States','en_US');
  const voices = [foreign,uk,us];
  assert.equal(chooseBusinessVoice(voices,uk.voiceURI),uk);
  assert.equal(chooseBusinessVoice(voices,foreign.voiceURI),us);
  assert.equal(chooseBusinessVoice(voices,'unknown'),us);
  assert.equal(chooseBusinessVoice(voices,''),undefined);
});

test('Business standardizes Android locales and does not force unfamiliar voices', () => {
  assert.equal(chooseBusinessVoice([null,{},voice('Malformed','en!'),voice('日本語','ja')]),undefined);
  assert.deepEqual(businessVoiceSettings(voice('English United States',' EN_us ')),{
    lang:'en-US',rate:0.97,pitch:1
  });
  assert.equal(businessVoiceSettings(voice('English UK','en_gb')).lang,'en-GB');
  assert.equal(businessVoiceSettings().lang,'en-US');
});
