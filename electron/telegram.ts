import type { NotificationResult } from './contracts';
import type { SettingsStore } from './settings';

type Fetcher = typeof fetch;

export class TelegramNotifier {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private lastSentAt = -Infinity;
  private lastAttemptAt = -Infinity;
  private retryUntil = -Infinity;
  private lastMessage = '';
  private sending = false;

  constructor(
    private readonly store: Pick<SettingsStore, 'getSettings' | 'getToken'>,
    fetcher: Fetcher = fetch,
    now: () => number = Date.now,
    private readonly timeoutMs = 8_000,
  ) {
    this.fetcher = fetcher;
    this.now = now;
  }

  private async request(token: string, chatId: string, text: string | null, signal: AbortSignal) {
    const method = text === null ? 'getChat' : 'sendMessage';
    const response = await this.fetcher(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(text === null ? { chat_id: chatId } : { chat_id: chatId, text }),
      redirect: 'error',
      signal,
    });
    const payload = await response.json().catch(() => null) as {
      ok?: boolean; result?: { message_id?: number; id?: number }; parameters?: { retry_after?: number };
    } | null;
    return { response, payload };
  }

  async send(kind: 'test' | 'help'): Promise<NotificationResult> {
    const settings = this.store.getSettings().telegram;
    const token = this.store.getToken();
    if (!token || !settings.chatId) return { ok: false, message: 'Telegram не настроен. Укажите Bot Token и Chat ID.' };
    if (this.sending) return { ok: false, message: 'Сообщение уже отправляется.' };

    const message = kind === 'test' ? null : settings.message;
    const elapsed = this.now() - this.lastSentAt;
    const delay = this.lastMessage === message ? 60_000 : 15_000;
    const waitMs = Math.max(delay - elapsed, 15_000 - (this.now() - this.lastAttemptAt), this.retryUntil - this.now());
    if (waitMs > 0) {
      return { ok: false, message: 'Повторная отправка пока недоступна.', retryAfterMs: waitMs };
    }

    this.sending = true;
    this.lastAttemptAt = this.now();
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const { response, payload } = await Promise.race([
        this.request(token, settings.chatId, message, controller.signal),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(new Error('Telegram timeout'));
          }, this.timeoutMs);
        }),
      ]);
      if (response.status === 429) {
        const seconds = Number(payload?.parameters?.retry_after ?? response.headers.get('Retry-After'));
        const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000;
        this.retryUntil = this.now() + retryAfterMs;
        return { ok: false, message: 'Telegram ограничил частоту сообщений. Повторите позже.', retryAfterMs };
      }
      if (message === null) {
        const accessible = response.ok && payload?.ok === true && Number.isSafeInteger(payload.result?.id) &&
          String(payload.result?.id) === settings.chatId;
        return accessible ? { ok: true, message: 'Telegram и чат доступны.' }
          : { ok: false, message: 'Telegram не подтвердил доступ к чату. Проверьте Bot Token и Chat ID.' };
      }
      const confirmed = payload?.ok === true && Number.isSafeInteger(payload.result?.message_id) &&
        Number(payload.result?.message_id) > 0;
      if (!response.ok || !confirmed) {
        return { ok: false, message: 'Telegram отклонил сообщение. Проверьте Bot Token, Chat ID и интернет.' };
      }
      this.lastSentAt = this.now();
      this.lastMessage = message;
      return { ok: true, message: 'Telegram подтвердил отправку сообщения.' };
    } catch {
      return { ok: false, message: 'Нет ответа Telegram. Проверьте подключение к интернету и повторите попытку.' };
    } finally {
      if (timeout) clearTimeout(timeout);
      this.sending = false;
    }
  }
}
