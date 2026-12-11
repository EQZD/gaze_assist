import assert from 'node:assert/strict';
import test from 'node:test';
import { TelegramNotifier } from '../electron/telegram';
import { DEFAULT_SETTINGS } from '../electron/validation';

const store = {
  getSettings: () => ({ ...DEFAULT_SETTINGS, telegram: { ...DEFAULT_SETTINGS.telegram, chatId: '1' } }),
  getToken: () => 'test-placeholder',
};

test('Telegram must return a sent message ID before reporting delivery', async () => {
  const notifier = new TelegramNotifier(store, async () => Response.json({ ok: true }));
  assert.equal((await notifier.send('help')).ok, false);
});

test('Telegram connection checks access to the configured chat without sending a message', async () => {
  const notifier = new TelegramNotifier(store, async (url, init) => {
    assert.match(String(url), /\/getChat$/u);
    assert.deepEqual(JSON.parse(String(init?.body)), { chat_id: '1' });
    return Response.json({ ok: true, result: { id: 1 } });
  });
  assert.equal((await notifier.send('test')).ok, true);
});

test('deadline includes a stalled response body', async () => {
  const notifier = new TelegramNotifier(store, async () => new Response(new ReadableStream()), () => 0, 20);
  assert.equal((await notifier.send('help')).ok, false);
});

test('Telegram retry_after in the JSON body controls the retry delay', async () => {
  const limited = new TelegramNotifier(store, async () =>
    Response.json({ ok: false, parameters: { retry_after: 125 } }, { status: 429 }));
  assert.equal((await limited.send('test')).retryAfterMs, 125_000);
  assert.equal((await limited.send('help')).ok, false);
});
