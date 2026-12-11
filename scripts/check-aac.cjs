const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function key(client, name) {
  const windowsVirtualKeyCode = name === 'Tab' ? 9 : 13;
  const event = { key: name, code: name, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode };
  const down = name === 'Enter' ? { type: 'keyDown', text: '\r', unmodifiedText: '\r' } : { type: 'rawKeyDown' };
  await client.call('Input.dispatchKeyEvent', { ...event, ...down });
  await client.call('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

function installTestVoices() {
  const synth = window.speechSynthesis;
  window.aacSpoken = [];
  synth.getVoices = () => [
    { lang: 'ru-RU', name: 'Тестовый голос 1', voiceURI: 'aac-local-1', localService: true },
    { lang: 'ru-RU', name: 'Тестовый голос 2', voiceURI: 'aac-local-2', localService: true },
    { lang: 'ru-RU', name: 'Тестовый облачный голос', voiceURI: 'aac-cloud', localService: false },
    { lang: 'en-US', name: 'Test English voice', voiceURI: 'aac-en', localService: true },
  ];
  window.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  synth.cancel = () => {};
  synth.speak = ({ text, voice, rate, volume }) => {
    window.aacSpoken.push({ text, voiceURI: voice.voiceURI, rate, volume, local: voice.localService });
  };
  synth.dispatchEvent(new Event('voiceschanged'));
}

async function probeLocalSpeech(client) {
  const localVoices = await client.evaluate(`new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const count = () => synth.getVoices().filter((voice) => voice.localService && /^ru(?:-|$)/i.test(voice.lang)).length;
    if (synth.getVoices().length) resolve(count());
    else {
      synth.addEventListener('voiceschanged', () => resolve(count()), { once: true });
      setTimeout(() => resolve(count()), 1800);
    }
  })`);
  await client.evaluate(`(() => {
    const synth = window.speechSynthesis;
    const speak = synth.speak.bind(synth);
    synth.speak = (utterance) => {
      utterance.addEventListener('end', () => window.aacPlatformSpeech = 'end');
      utterance.addEventListener('error', (event) => window.aacPlatformSpeech = event.error);
      speak(utterance);
    };
  })()`);
  return localVoices;
}

async function checkAac(client, { click, waitFor, inspectLayout, userData }) {
  const settings = () => client.evaluate('window.gaze.getSettings()');
  const lastPhrase = 'document.querySelector(".aac-last strong")?.textContent';
  const heading = 'document.querySelector(".aac-shell h1")?.textContent';
  const focus = (id) => client.evaluate(`document.querySelector('[data-gaze-id=${JSON.stringify(id)}]').focus()`);
  const catalogue = await client.evaluate('window.gaze.getPhrases()');
  assert.ok(catalogue.length >= 30);
  assert.equal(new Set(catalogue).size, catalogue.length);
  assert.equal(await client.evaluate('document.querySelectorAll(".aac-grid--home button").length'), 4);
  assert.equal(await client.evaluate('typeof window.require'), 'undefined');

  // Exercise the actual platform first. If it has no Russian voice, verify the visual fallback.
  const localVoices = await probeLocalSpeech(client);
  await client.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await focus('home-phrase-0');
  await key(client, 'Enter');
  await waitFor(async () => await client.evaluate(lastPhrase) === 'Да', 'keyboard selects a phrase', 4000);
  if (localVoices) {
    assert.equal(await waitFor(() => client.evaluate('window.aacPlatformSpeech'), 'local speech completion'), 'end');
    if (localVoices > 1) {
      await click(client, 'nav-settings');
      await click(client, 'settings-tab-speech');
      await click(client, 'voice-next');
      await waitFor(async () => Boolean((await settings()).speech.voiceURI), 'saving the second installed Windows voice');
      await client.evaluate('window.aacPlatformSpeech = null');
      await click(client, 'voice-preview');
      assert.equal(await waitFor(() => client.evaluate('window.aacPlatformSpeech'), 'preview of second Windows voice'), 'end');
      assert.equal(await client.evaluate(lastPhrase), 'Да');
      await click(client, 'nav-home');
    }
  } else {
    await waitFor(() => client.evaluate('document.querySelector(".aac-toast")?.textContent.includes("Локальный русский голос")'),
      'visible fallback without a Windows voice');
  }
  process.stdout.write(`Platform Russian voices: ${localVoices}; ${localVoices ? 'local speech completed' : 'visual fallback verified'}\n`);

  await client.evaluate(`(${installTestVoices})()`);
  await focus('nav-categories');
  await key(client, 'Enter');
  await waitFor(() => client.evaluate('document.activeElement.textContent === "Категории"'), 'keyboard focus moves to the category heading');
  await key(client, 'Tab');
  assert.equal(await client.evaluate('document.activeElement.dataset.gazeId'), 'category-0');
  assert.equal(await client.evaluate('document.querySelectorAll(".aac-grid--categories button").length'), 8);
  await click(client, 'category-2', true);
  await click(client, 'phrase-Еда и напитки-0-0');
  assert.equal(await client.evaluate(lastPhrase), 'Хочу пить');
  await click(client, 'nav-categories');
  await click(client, 'category-suggestions');
  const suggestionLabels = 'Array.from(document.querySelectorAll(".aac-grid--suggestions .aac-tile__label"), label => label.textContent)';
  const suggestionsBefore = await client.evaluate(suggestionLabels);
  await click(client, 'suggest-0');
  assert.equal(await client.evaluate(lastPhrase), 'Хочу есть');
  assert.deepEqual(await client.evaluate(suggestionLabels), suggestionsBefore, 'suggestion slots stay fixed when a phrase is spoken');

  await click(client, 'nav-pause');
  assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll(".aac-shell--paused button"), b => b.dataset.gazeId)'), ['resume-gaze']);
  await key(client, 'Tab');
  assert.equal(await client.evaluate('document.activeElement.dataset.gazeId'), 'resume-gaze');
  await key(client, 'Enter');
  await waitFor(async () => await client.evaluate(heading) === 'Подсказки', 'resuming returns to the former screen');

  await click(client, 'nav-settings');
  await click(client, 'settings-tab-speech');
  await click(client, 'voice-next');
  await waitFor(async () => (await settings()).speech.voiceURI === 'aac-local-2', 'selecting a different voice');
  await click(client, 'speech-faster');
  await waitFor(async () => (await settings()).speech.rate === 1.1, 'saving speech rate');
  await click(client, 'volume-down');
  await waitFor(async () => (await settings()).speech.volume === 0.9, 'saving speech volume');
  await click(client, 'voice-preview');
  assert.equal(await client.evaluate(lastPhrase), 'Хочу есть');
  await click(client, 'repeat-last');
  assert.deepEqual(await client.evaluate('window.aacSpoken.at(-1)'), {
    text: 'Хочу есть', voiceURI: 'aac-local-2', rate: 1.1, volume: 0.9, local: true,
  });

  await click(client, 'settings-tab-phrases');
  async function enterPhrase(text) {
    await client.evaluate('(() => { const input = document.querySelector(".aac-settings-body form input"); input.focus(); input.select(); })()');
    await client.call('Input.insertText', { text });
    await key(client, 'Enter');
    await waitFor(async () => (await settings()).customPhrases.includes(text) &&
      await client.evaluate('document.querySelector(".aac-settings-body form input")?.value === ""'),
    `saving the phrase ${text}`);
  }
  const longPhrase = 'Хочу попросить вас открыть окно и принести мне воды, когда у вас будет свободная минута.';
  const customPhrases = [
    'Временная фраза', 'Откройте окно', 'Позвать помощь', 'Включите музыку', 'Принесите книгу', longPhrase,
    'Уберите, пожалуйста, со стола кружку и поставьте рядом телефон, чтобы я мог связаться с семьёй.',
    'Пожалуйста, пододвиньте кресло поближе к окну, чтобы мне было удобнее смотреть на улицу.',
  ];
  for (const text of customPhrases) {
    await enterPhrase(text);
  }
  await click(client, 'custom-prev');
  await click(client, 'custom-edit-1');
  await click(client, 'custom-delete-0');
  assert.ok((await settings()).customPhrases.includes('Временная фраза'));
  await click(client, 'custom-keep-0');
  await click(client, 'custom-delete-0');
  await click(client, 'custom-confirm-delete-0');
  await waitFor(async () => !(await settings()).customPhrases.includes('Временная фраза'), 'explicit deletion');
  await enterPhrase('Приоткройте окно');
  assert.ok(!(await settings()).customPhrases.includes('Откройте окно'));

  await click(client, 'nav-categories');
  await click(client, 'category-5');
  await click(client, 'phrases-next');
  await click(client, 'phrase-Общение-1-1');
  assert.equal(await client.evaluate(lastPhrase), 'Позвать помощь');
  assert.equal(await client.evaluate(heading), 'Общение', 'custom phrases with the same text only speak');
  await click(client, 'phrases-next');
  await click(client, 'phrase-Общение-2-0');
  assert.equal(await client.evaluate(lastPhrase), longPhrase);
  await inspectLayout(client, true);
  assert.ok((await settings()).phraseHistory.includes('preset:Хочу есть'));
  for (const [mode, count] of [['low', 4], ['high', 9], ['medium', 6]]) {
    await click(client, 'nav-settings');
    await click(client, 'settings-tab-access');
    await click(client, 'change-mode');
    await click(client, `mode-${mode}`);
    await waitFor(async () => (await settings()).gazeMode === mode &&
      await client.evaluate('document.querySelectorAll(".aac-grid--home button").length') === count, `${count} gaze buttons`);
  }
  for (const [language, label, locale] of [['EN', 'Yes', 'en-US'], ['KZ', 'Иә', 'kk-KZ'], ['RU', 'Да', 'ru-RU']]) {
    await click(client, 'nav-settings');
    await click(client, 'settings-tab-language');
    await click(client, `lang-${language}`);
    await waitFor(async () => (await settings()).language === language &&
      await client.evaluate('document.documentElement.lang') === locale, `interface language ${language}`);
    await click(client, 'nav-home');
    await click(client, 'home-phrase-0');
    assert.equal(await client.evaluate(lastPhrase), label);
    if (language === 'EN') assert.equal(await client.evaluate('window.aacSpoken.at(-1).voiceURI'), 'aac-en');
    if (language === 'KZ') assert.match(await client.evaluate('document.querySelector(".aac-toast").textContent'), /жүйелік дауыс/u);
  }
  await click(client, 'nav-settings');
  await click(client, 'settings-tab-phrases');
  await click(client, 'clear-history');
  await click(client, 'confirm-clear-history');
  await waitFor(async () => (await settings()).phraseHistory.length === 0, 'cleared history');
  const saved = await settings();
  const disk = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).settings;
  assert.deepEqual(disk.speech, saved.speech);
  assert.deepEqual(disk.customPhrases, saved.customPhrases);
  assert.equal(disk.gazeMode, saved.gazeMode);
  assert.equal(disk.language, saved.language);
  assert.deepEqual(disk.phraseHistory, []);
  await client.call('Page.reload');
  await waitFor(() => client.evaluate('Boolean(document.querySelector("[data-gaze-id=station-board]")?.getClientRects().length)'), 'renderer reload');
  assert.deepEqual((await settings()).customPhrases, saved.customPhrases);
  assert.deepEqual((await settings()).speech, saved.speech);
  process.stdout.write(`PASS: AAC ${catalogue.length} phrases, keyboard, pause, offline speech path, replay, editing and persistence\n`);
}

module.exports = { checkAac, probeLocalSpeech };
