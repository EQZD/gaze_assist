import assert from 'node:assert/strict';
import test from 'node:test';
import { phrases, suggestedPhrases } from '../src/ui/phrases';
import { russianVoices, SpeechService } from '../src/ui/speech';

test('required AAC phrases and context suggestions are available', () => {
  for (const text of ['Да', 'Нет', 'Мне больно', 'Хочу пить', 'Хочу есть', 'Мне неудобно', 'Спасибо', 'Хочу спать', 'Позвать близкого', 'Позвать помощь']) {
    assert.ok(phrases.some((phrase) => phrase.text === text), text);
  }
  assert.ok(suggestedPhrases('Хочу пить').some((phrase) => phrase.text === 'Хочу есть'));
  assert.ok(suggestedPhrases('Мне больно').some((phrase) => phrase.text === 'Мне холодно'));
  assert.deepEqual(suggestedPhrases('Позвать близкого').map((phrase) => phrase.text), ['Позовите врача', 'Позовите медсестру']);
  assert.deepEqual(suggestedPhrases('Позовите врача').map((phrase) => phrase.text), ['Позовите медсестру', 'Позвать близкого']);
  assert.ok(suggestedPhrases('Хочу спать').some((phrase) => phrase.text === 'Хочу отдохнуть'));
  assert.ok(suggestedPhrases('Мне жарко').some((phrase) => phrase.text === 'Мне неудобно'));
});

test('speech cancels previous utterance before every new selection', () => {
  const spoken: string[] = [];
  let cancelled = 0;
  const russianVoice = { lang: 'ru-RU', voiceURI: 'ru', name: 'Russian', localService: true } as SpeechSynthesisVoice;
  const synthesis = {
    getVoices: () => [russianVoice],
    cancel: () => { cancelled += 1; },
    speak: (utterance: SpeechSynthesisUtterance) => { spoken.push(utterance.text); },
  } as SpeechSynthesis;
  const OriginalUtterance = globalThis.SpeechSynthesisUtterance;
  globalThis.SpeechSynthesisUtterance = class {
    constructor(public text: string) {}
  } as typeof SpeechSynthesisUtterance;
  try {
    const service = new SpeechService(synthesis);
    const settings = { voiceURI: '', rate: 1, volume: 0.8 };
    assert.equal(service.speak('Да', settings, () => assert.fail('Unexpected speech error')), true);
    assert.equal(service.speak('Нет', settings, () => assert.fail('Unexpected speech error')), true);
    assert.deepEqual(spoken, ['Да', 'Нет']);
    assert.equal(cancelled, 2);
  } finally {
    globalThis.SpeechSynthesisUtterance = OriginalUtterance;
  }
});

test('missing Russian voice reports an error and does not queue speech', () => {
  let spoken = false;
  let error = '';
  const synthesis = {
    getVoices: () => [{ lang: 'en-US', voiceURI: 'en' }],
    cancel: () => {},
    speak: () => { spoken = true; },
  } as unknown as SpeechSynthesis;
  assert.deepEqual(russianVoices(synthesis), []);
  assert.equal(new SpeechService(synthesis).speak('Да', { voiceURI: '', rate: 1, volume: 1 }, (message) => { error = message; }), false);
  assert.match(error, /Локальный русский голос/);
  assert.equal(spoken, false);
});

test('cloud-only Russian voice does not trigger network speech', () => {
  let spoken = false;
  let error = '';
  const cloudVoice = { lang: 'ru-RU', voiceURI: 'cloud-ru', localService: false } as SpeechSynthesisVoice;
  const synthesis = {
    getVoices: () => [cloudVoice],
    cancel: () => {},
    speak: () => { spoken = true; },
  } as unknown as SpeechSynthesis;
  assert.deepEqual(russianVoices(synthesis), []);
  assert.equal(new SpeechService(synthesis).speak('Да', { voiceURI: 'cloud-ru', rate: 1, volume: 1 }, (message) => { error = message; }), false);
  assert.match(error, /Локальный русский голос/);
  assert.equal(spoken, false);
});
