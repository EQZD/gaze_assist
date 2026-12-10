import { validateCalibrationProfile } from './calibrationSchema';
import type { AppSettings, TelegramInput } from './contracts';

export const DEFAULT_MESSAGE = 'Требуется помощь. Пользователь запросил экстренную помощь через Gaze Assistant.';

export const DEFAULT_SETTINGS: AppSettings = {
  cameraId: '',
  dwellMs: 1500,
  speech: { voiceURI: '', rate: 1, volume: 1 },
  fullscreen: true,
  autostart: false,
  customPhrases: [],
  calibration: null,
  telegram: { configured: false, chatId: '', recipientName: '', message: DEFAULT_MESSAGE },
};

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown, max: number, allowEmpty = true): string {
  if (typeof value !== 'string') throw new Error('Ожидался текст.');
  const clean = value.trim();
  if (clean.length > max || (!allowEmpty && clean.length === 0) || /[\u0000-\u001f\u007f]/u.test(clean)) {
    throw new Error('Недопустимая длина или символы текста.');
  }
  return clean;
}

function bounded(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Число должно быть от ${min} до ${max}.`);
  }
  return value;
}

function keys(value: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error('Неизвестное поле настроек.');
}

export function validateSettingsPatch(value: unknown): Partial<Omit<AppSettings, 'calibration' | 'telegram' | 'customPhrases'>> {
  if (!object(value)) throw new Error('Недопустимые настройки.');
  keys(value, ['cameraId', 'dwellMs', 'speech', 'fullscreen', 'autostart']);
  const patch: Partial<Omit<AppSettings, 'calibration' | 'telegram' | 'customPhrases'>> = {};
  if ('cameraId' in value) patch.cameraId = text(value.cameraId, 256);
  if ('dwellMs' in value) patch.dwellMs = bounded(value.dwellMs, 500, 5000);
  if ('fullscreen' in value) {
    if (typeof value.fullscreen !== 'boolean') throw new Error('Неверное значение полноэкранного режима.');
    patch.fullscreen = value.fullscreen;
  }
  if ('autostart' in value) {
    if (typeof value.autostart !== 'boolean') throw new Error('Неверное значение автозапуска.');
    patch.autostart = value.autostart;
  }
  if ('speech' in value) {
    if (!object(value.speech)) throw new Error('Неверные настройки речи.');
    keys(value.speech, ['voiceURI', 'rate', 'volume']);
    patch.speech = {
      voiceURI: text(value.speech.voiceURI, 256),
      rate: bounded(value.speech.rate, 0.5, 2),
      volume: bounded(value.speech.volume, 0, 1),
    };
  }
  return patch;
}

export function validatePhrases(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 60) throw new Error('Допустимо не более 60 фраз.');
  const phrases = value.map((phrase) => text(phrase, 100, false));
  if (new Set(phrases.map((phrase) => phrase.toLocaleLowerCase('ru'))).size !== phrases.length) {
    throw new Error('Фразы не должны повторяться.');
  }
  return phrases;
}

export function validateTelegramInput(value: unknown): TelegramInput {
  if (!object(value)) throw new Error('Недопустимые параметры Telegram.');
  keys(value, ['botToken', 'chatId', 'recipientName', 'message']);
  const chatId = text(value.chatId, 64);
  if (chatId && !/^-?\d{1,20}$/u.test(chatId)) throw new Error('Chat ID должен состоять из цифр.');
  const botToken = value.botToken === undefined ? undefined : text(value.botToken, 100);
  if (botToken && !/^\d+:[A-Za-z0-9_-]{20,}$/u.test(botToken)) throw new Error('Неверный формат Bot Token.');
  return {
    botToken,
    chatId,
    recipientName: text(value.recipientName, 80),
    message: text(value.message, 1000, false),
  };
}

export function validateStoredSettings(value: unknown): AppSettings {
  if (!object(value) || !object(value.telegram)) throw new Error('Файл настроек повреждён.');
  const patch = validateSettingsPatch({
    cameraId: value.cameraId,
    dwellMs: value.dwellMs,
    speech: value.speech,
    fullscreen: value.fullscreen,
    autostart: value.autostart,
  });
  const telegram = validateTelegramInput({
    chatId: value.telegram.chatId,
    recipientName: value.telegram.recipientName,
    message: value.telegram.message,
  });
  const calibration = validateCalibrationProfile(value.calibration);
  if (value.calibration !== null && !calibration) throw new Error('Калибровка повреждена.');
  return {
    ...DEFAULT_SETTINGS,
    ...patch,
    speech: patch.speech ?? DEFAULT_SETTINGS.speech,
    customPhrases: validatePhrases(value.customPhrases),
    calibration,
    telegram: {
      configured: false,
      chatId: telegram.chatId,
      recipientName: telegram.recipientName,
      message: telegram.message,
    },
  };
}
