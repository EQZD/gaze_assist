import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SettingsStore } from '../electron/settings';
import { DEFAULT_SETTINGS, validatePhrases, validateSettingsPatch, validateStoredSettings, validateTelegramInput } from '../electron/validation';
import { TelegramNotifier } from '../electron/telegram';

test('settings validation rejects unsafe values and preserves valid settings', () => {
  assert.equal(validateSettingsPatch({ dwellMs: 5000 }).dwellMs, 5000);
  assert.throws(() => validateSettingsPatch({ dwellMs: 499 }));
  assert.throws(() => validateSettingsPatch({ speech: { voiceURI: '', rate: Infinity, volume: 1 } }));
  assert.throws(() => validateSettingsPatch({ telegram: { botToken: 'secret' } }));
  assert.deepEqual(validateStoredSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  assert.throws(() => validateStoredSettings({ ...DEFAULT_SETTINGS, calibration: { version: 1 } }));
});

test('Telegram and custom phrase input validation', () => {
  assert.equal(validateTelegramInput({ chatId: '-100123', recipientName: 'Мама', message: 'Помощь' }).chatId, '-100123');
  assert.throws(() => validateTelegramInput({ chatId: 'user', recipientName: '', message: 'Помощь' }));
  assert.throws(() => validateTelegramInput({ botToken: 'bad', chatId: '123', recipientName: '', message: 'Помощь' }));
  assert.deepEqual(validatePhrases(['Мне холодно']), ['Мне холодно']);
  assert.throws(() => validatePhrases(['Мне холодно', 'мне холодно']));
});

test('Telegram notification needs configuration and an API success response', async () => {
  let calls = 0;
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.telegram.chatId = '123';
  const store = { getSettings: () => settings, getToken: () => '' };
  const fetcher: typeof fetch = async (_url, options) => {
    calls += 1;
    assert.equal(options?.method, 'POST');
    assert.equal(JSON.parse(String(options?.body)).chat_id, '123');
    return new Response(JSON.stringify({ ok: false }), { status: 400 });
  };
  const notifier = new TelegramNotifier(store, fetcher);
  assert.equal((await notifier.send('help')).ok, false);
  assert.equal(calls, 0);
  store.getToken = () => '123:secret';
  assert.equal((await notifier.send('help')).ok, false);
  assert.equal(calls, 1);
});

test('Telegram rate limit blocks duplicates after confirmed send', async () => {
  let now = 0;
  let calls = 0;
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.telegram.chatId = '123';
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true, result: { message_id: calls } }), { status: 200 });
  };
  const notifier = new TelegramNotifier({ getSettings: () => settings, getToken: () => '123:secret' }, fetcher, () => now);
  assert.equal((await notifier.send('help')).ok, true);
  assert.equal((await notifier.send('help')).ok, false);
  assert.equal(calls, 1);
  now = 60_001;
  assert.equal((await notifier.send('help')).ok, true);
  assert.equal(calls, 2);
});

test('Telegram network failure remains an explicit failure', async () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.telegram.chatId = '123';
  const fetcher: typeof fetch = async () => { throw new Error('network down'); };
  const notifier = new TelegramNotifier({ getSettings: () => settings, getToken: () => '123:secret' }, fetcher);
  const result = await notifier.send('help');
  assert.equal(result.ok, false);
  assert.match(result.message, /Нет ответа Telegram/u);
  assert.doesNotMatch(result.message, /123:secret/u);
  assert.equal((await notifier.send('test')).ok, false);
});

test('Telegram 429 backoff and hung request block overlapping sends', async () => {
  let now = 0;
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.telegram.chatId = '123';
  const store = { getSettings: () => settings, getToken: () => '123:secret' };
  const limited = new TelegramNotifier(store, async () => new Response('', { status: 429, headers: { 'Retry-After': '30' } }), () => now);
  const first = await limited.send('test');
  assert.equal(first.ok, false);
  assert.equal(first.retryAfterMs, 30_000);
  assert.equal((await limited.send('help')).retryAfterMs, 30_000);
  now = 30_001;
  assert.equal((await limited.send('help')).retryAfterMs, 30_000);

  const hungFetcher: typeof fetch = async () => new Promise<Response>(() => undefined);
  const hung = new TelegramNotifier(store, hungFetcher, () => 0, 15);
  const pending = hung.send('help');
  assert.match((await hung.send('test')).message, /уже отправляется/u);
  const timeout = await pending;
  assert.equal(timeout.ok, false);
  assert.match(timeout.message, /Нет ответа Telegram/u);
  assert.equal((await hung.send('test')).ok, false);
});

const fakeEncryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
  decryptString: (value: Buffer) => value.toString('utf8').replace(/^encrypted:/u, ''),
};

test('profiles migrate existing settings and isolate personal data across switches and restarts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-profiles-'));
  try {
    const old = { ...DEFAULT_SETTINGS, gazeMode: 'low', language: 'KZ', cameraId: 'camera-1', customPhrases: ['Сәлем'],
      speech: { voiceURI: 'kk-test', volume: 0.7, rate: 0.9 } };
    await writeFile(path.join(directory, 'settings.json'), JSON.stringify({ version: 2, settings: old, telegramToken: '' }));
    const store = new SettingsStore(directory, fakeEncryption);
    await store.load();
    const first = store.getProfiles();
    assert.equal(first.activeId, 'default');
    assert.deepEqual(first.settings.customPhrases, ['Сәлем']);
    await Promise.all([store.rememberWords(['Сәлем']), store.rememberWords(['Рақмет']),
      store.saveSettings({ sensitivity: 1.2, dwellOverrideMs: 2000, trackingAlgorithm: 'adaptive', theme: 'dark' })]);
    const second = await store.createProfile('Second');
    assert.notEqual(second.activeId, first.activeId);
    assert.deepEqual(second.settings.wordHistory, []);
    assert.deepEqual(second.settings.customPhrases, []);
    assert.equal(second.settings.cameraId, 'camera-1');
    assert.equal(second.settings.trackingAlgorithm, 'adaptive');
    assert.equal(second.settings.trackingPreset, 'stable');
    assert.equal(second.settings.dwellOverrideMs, null);
    await store.saveSettings({ language: 'EN' });
    const restored = await store.switchProfile(first.activeId);
    assert.equal(restored.settings.language, 'KZ');
    assert.equal(restored.settings.gazeMode, 'low');
    assert.equal(restored.settings.sensitivity, 1.2);
    assert.equal(restored.settings.dwellOverrideMs, 2000);
    assert.equal(restored.settings.speech.voiceURI, 'kk-test');
    assert.equal(restored.settings.theme, 'dark');
    assert.deepEqual(restored.settings.wordHistory, ['сәлем', 'рақмет']);
    const reopened = new SettingsStore(directory, fakeEncryption);
    await reopened.load();
    assert.equal(reopened.getProfiles().activeId, first.activeId);
    assert.equal((await reopened.switchProfile(second.activeId)).settings.language, 'EN');
    assert.equal((await reopened.deleteProfile(second.activeId)).activeId, first.activeId);
    await assert.rejects(reopened.deleteProfile(first.activeId), /удалить профиль/u);
    await assert.rejects(reopened.rememberWords(['a sentence']), /история слов/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('settings store persists and serializes concurrent updates', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    const store = new SettingsStore(directory, fakeEncryption);
    await store.load();
    await Promise.all([
      store.saveSettings({ cameraId: 'camera-1' }),
      store.saveSettings({ dwellMs: 2500 }),
    ]);
    await store.saveTelegram({ botToken: '123456:abcdefghijklmnopqrstuvwxyz', chatId: '123', recipientName: 'Мама', message: 'Помощь' });
    const saved = await readFile(path.join(directory, 'settings.json'), 'utf8');
    const envelope = JSON.parse(saved);
    assert.doesNotMatch(saved, /123456:abcdefghijklmnopqrstuvwxyz/u);
    assert.equal(envelope.version, 2);
    assert.equal(envelope.settings.telegram.chatId, '123');
    assert.equal(envelope.telegramToken, Buffer.from('encrypted:123456:abcdefghijklmnopqrstuvwxyz').toString('base64'));
    assert.equal((await readdir(directory)).includes('telegram-token.bin'), false);
    const reopened = new SettingsStore(directory, fakeEncryption);
    await reopened.load();
    assert.equal(reopened.getSettings().cameraId, 'camera-1');
    assert.equal(reopened.getSettings().dwellMs, 2500);
    assert.equal(reopened.getSettings().telegram.configured, true);
    assert.equal(reopened.getToken(), '123456:abcdefghijklmnopqrstuvwxyz');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('settings store rejects a damaged JSON file without copying possible secrets', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    await writeFile(path.join(directory, 'settings.json'), '{broken json');
    const store = new SettingsStore(directory, fakeEncryption);
    await store.load();
    assert.equal(store.getSettings().dwellMs, 2000);
    assert.equal((await readdir(directory)).some((file) => file.startsWith('settings.json.corrupt-')), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('settings write failure keeps the previous credential and recipient together', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    let rejectSettingsOnce = false;
    const writer = async (file: string, value: string) => {
      if (rejectSettingsOnce && file.endsWith('settings.json')) {
        rejectSettingsOnce = false;
        throw new Error('settings disk failure');
      }
      await writeFile(file, value);
    };
    const store = new SettingsStore(directory, fakeEncryption, writer);
    await store.load();
    await store.saveTelegram({ botToken: '123456:abcdefghijklmnopqrstuvwxyz', chatId: '123', recipientName: 'Мама', message: 'Помощь' });
    rejectSettingsOnce = true;
    await assert.rejects(store.saveTelegram({ botToken: '654321:abcdefghijklmnopqrstuvwxyz', chatId: '456', recipientName: 'Папа', message: 'Помощь' }));
    assert.equal(store.getToken(), '123456:abcdefghijklmnopqrstuvwxyz');
    assert.equal(store.getSettings().telegram.chatId, '123');
    const reopened = new SettingsStore(directory, fakeEncryption);
    await reopened.load();
    assert.equal(reopened.getToken(), '123456:abcdefghijklmnopqrstuvwxyz');
    assert.equal(reopened.getSettings().telegram.chatId, '123');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('legacy settings and encrypted token migrate together then clear without an orphan', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    const legacy = structuredClone(DEFAULT_SETTINGS);
    legacy.telegram.chatId = '123';
    await writeFile(path.join(directory, 'settings.json'), JSON.stringify(legacy));
    await writeFile(path.join(directory, 'telegram-token.bin'), Buffer.from('encrypted:123456:abcdefghijklmnopqrstuvwxyz').toString('base64'));
    const store = new SettingsStore(directory, fakeEncryption);
    await store.load();
    assert.equal(store.getSettings().telegram.configured, true);
    assert.equal((await readdir(directory)).includes('telegram-token.bin'), false);
    assert.equal(JSON.parse(await readFile(path.join(directory, 'settings.json'), 'utf8')).version, 2);
    await store.saveTelegram({ botToken: '', chatId: '123', recipientName: '', message: 'Помощь' });
    const reopened = new SettingsStore(directory, fakeEncryption);
    await reopened.load();
    assert.equal(reopened.getToken(), '');
    assert.equal(reopened.getSettings().telegram.configured, false);
    assert.equal(JSON.parse(await readFile(path.join(directory, 'settings.json'), 'utf8')).telegramToken, '');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('readers observe the old pair until the new envelope write completes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    let release: (() => void) | undefined;
    let hold = false;
    const writer = async (file: string, value: string) => {
      if (hold) await new Promise<void>((resolve) => { release = resolve; });
      await writeFile(file, value);
    };
    const store = new SettingsStore(directory, fakeEncryption, writer);
    await store.load();
    await store.saveTelegram({ botToken: '123456:abcdefghijklmnopqrstuvwxyz', chatId: '123', recipientName: '', message: 'Помощь' });
    hold = true;
    const pending = store.saveTelegram({ botToken: '654321:abcdefghijklmnopqrstuvwxyz', chatId: '456', recipientName: '', message: 'Помощь' });
    while (!release) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(store.getToken(), '123456:abcdefghijklmnopqrstuvwxyz');
    assert.equal(store.getSettings().telegram.chatId, '123');
    const reopened = new SettingsStore(directory, fakeEncryption);
    await reopened.load();
    assert.equal(reopened.getToken(), '123456:abcdefghijklmnopqrstuvwxyz');
    assert.equal(reopened.getSettings().telegram.chatId, '123');
    release();
    await pending;
    assert.equal(store.getToken(), '654321:abcdefghijklmnopqrstuvwxyz');
    assert.equal(store.getSettings().telegram.chatId, '456');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('malformed ciphertext fails closed and cannot reach renderer projection', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gaze-store-'));
  try {
    const stored = { version: 2, settings: { ...DEFAULT_SETTINGS, telegram: { ...DEFAULT_SETTINGS.telegram, chatId: '123' } }, telegramToken: '!!!' };
    await writeFile(path.join(directory, 'settings.json'), JSON.stringify(stored));
    const store = new SettingsStore(directory, fakeEncryption);
    await store.load();
    assert.equal(store.getToken(), '');
    assert.equal(store.getSettings().telegram.configured, false);
    assert.equal('telegramToken' in store.getSettings(), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
