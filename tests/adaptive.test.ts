import assert from 'node:assert/strict';
import test from 'node:test';
import { gazeModes, recommendGazeMode } from '../electron/gazeModes';
import { phrases } from '../electron/phraseCatalog';
import { predictNext } from '../electron/phraseHistory';
import { DEFAULT_SETTINGS, validateStoredSettings, validateSettingsPatch } from '../electron/validation';
import { translate } from '../src/ui/locale';
import { localVoices } from '../src/ui/speech';

test('gaze accuracy maps to the required layouts and dwell times', () => {
  assert.deepEqual([0.035, 0.06, 0.085].map((error) => gazeModes[recommendGazeMode(error)]), [
    { buttons: 9, dwellMs: 2000 }, { buttons: 6, dwellMs: 2000 }, { buttons: 4, dwellMs: 2000 },
  ]);
  const { gazeMode, phraseHistory, language, ...previous } = DEFAULT_SETTINGS;
  assert.equal(validateStoredSettings(previous).gazeMode, 'low');
  assert.equal(validateStoredSettings(previous).language, 'RU');
  assert.throws(() => validateSettingsPatch({ gazeMode: 'invalid' }));
  assert.throws(() => validateSettingsPatch({ language: 'other' }));
});

test('defaults show the cursor and enable the stable filter while preserving user controls', () => {
  const { trackingPreset, showGazeCursor, ...old } = DEFAULT_SETTINGS;
  const migrated = validateStoredSettings({ ...old, trackingAlgorithm: 'standard', gazeMode: 'high', dwellOverrideMs: 2500 });
  assert.deepEqual([migrated.trackingPreset, migrated.trackingAlgorithm, migrated.showGazeCursor], ['stable', 'adaptive', true]);
  assert.equal(validateStoredSettings({ ...migrated, showGazeCursor: false }).showGazeCursor, false);
  assert.equal(migrated.gazeMode, 'high');
  assert.equal(migrated.dwellOverrideMs, 2500);
  assert.equal(validateStoredSettings({ ...migrated, trackingAlgorithm: 'standard' }).trackingAlgorithm, 'standard');
  assert.throws(() => validateSettingsPatch({ trackingPreset: 'unknown' }));
  assert.throws(() => validateSettingsPatch({ showGazeCursor: 1 }));
});

test('first-order prediction ranks available successors and ignores deleted phrases', () => {
  const history = ['a', 'b', 'a', 'b', 'a', 'c', 'a', 'deleted'];
  const available = new Set(['a', 'b', 'c']);
  assert.deepEqual(predictNext(history, 'a', available), [
    { id: 'b', probability: 2 / 3 }, { id: 'c', probability: 1 / 3 },
  ]);
  assert.deepEqual(predictNext([], 'a', available), []);
});

test('preset phrases and categories have translations and speech selects the locale', () => {
  for (const { text, category } of phrases) for (const language of ['KZ', 'EN'] as const) {
    assert.notEqual(translate(language, text), text);
    assert.notEqual(translate(language, category), category);
  }
  const voices = {
    getVoices: () => [{ lang: 'en-GB', localService: true }, { lang: 'en-US', localService: true },
      { lang: 'kk-KZ', localService: true }, { lang: 'ru-RU', localService: false }],
  } as SpeechSynthesis;
  assert.equal(localVoices(voices, 'EN')[0].lang, 'en-US');
  assert.equal(localVoices(voices, 'KZ')[0].lang, 'kk-KZ');
  assert.deepEqual(localVoices(voices, 'RU'), []);
});
