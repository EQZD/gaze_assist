import { validateCalibrationProfile } from './calibrationSchema';
import { HISTORY_LIMIT } from './phraseHistory';
import { validateAnalyticsRun } from './analyticsData';
import type { AppSettings, SettingsPatch, TelegramInput } from './contracts';

export const DEFAULT_MESSAGE = 'Требуется помощь. Пользователь запросил экстренную помощь через Gaze Assistant.';
export const WORD_HISTORY_LIMIT = 500;
export const ANALYTICS_HISTORY_LIMIT = 30;

export const DEFAULT_SETTINGS: AppSettings = {
  cameraId: '',
  dwellMs: 2000,
  dwellOverrideMs: null,
  sensitivity: 1,
  trackingAlgorithm: 'adaptive',
  trackingPreset: 'stable',
  showGazeCursor: true,
  gazeMode: 'low',
  language: 'RU',
  speech: { voiceURI: '', rate: 1, volume: 1 },
  fullscreen: true,
  autostart: false,
  customPhrases: [],
  phraseHistory: [],
  wordHistory: [],
  analytics: [],
  theme: 'light',
  tutorialSeen: false,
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

export function validateSettingsPatch(value: unknown): SettingsPatch {
  if (!object(value)) throw new Error('Недопустимые настройки.');
  keys(value, ['cameraId', 'dwellMs', 'dwellOverrideMs', 'sensitivity', 'trackingAlgorithm', 'trackingPreset', 'showGazeCursor', 'gazeMode',
    'language', 'speech', 'fullscreen', 'autostart', 'theme', 'tutorialSeen']);
  const patch: SettingsPatch = {};
  if ('cameraId' in value) patch.cameraId = text(value.cameraId, 256);
  if ('dwellMs' in value) patch.dwellMs = bounded(value.dwellMs, 500, 5000);
  if ('dwellOverrideMs' in value) patch.dwellOverrideMs = value.dwellOverrideMs === null
    ? null : bounded(value.dwellOverrideMs, 500, 5000);
  if ('sensitivity' in value) patch.sensitivity = bounded(value.sensitivity, 0.5, 1.5);
  if ('trackingAlgorithm' in value) {
    if (value.trackingAlgorithm !== 'standard' && value.trackingAlgorithm !== 'adaptive') throw new Error('Неверный алгоритм.');
    patch.trackingAlgorithm = value.trackingAlgorithm;
  }
  if ('trackingPreset' in value) {
    if (value.trackingPreset !== 'stable' && value.trackingPreset !== 'balanced' && value.trackingPreset !== 'fast') {
      throw new Error('Неверный режим стабилизации.');
    }
    patch.trackingPreset = value.trackingPreset;
  }
  if ('showGazeCursor' in value) {
    if (typeof value.showGazeCursor !== 'boolean') throw new Error('Неверная видимость указателя.');
    patch.showGazeCursor = value.showGazeCursor;
  }
  if ('theme' in value) {
    if (value.theme !== 'light' && value.theme !== 'dark') throw new Error('Неверная тема.');
    patch.theme = value.theme;
  }
  if ('tutorialSeen' in value) {
    if (typeof value.tutorialSeen !== 'boolean') throw new Error('Неверный статус обучения.');
    patch.tutorialSeen = value.tutorialSeen;
  }
  if ('language' in value) {
    if (value.language !== 'RU' && value.language !== 'KZ' && value.language !== 'EN') throw new Error('Неверный язык.');
    patch.language = value.language;
  }
  if ('gazeMode' in value) {
    if (value.gazeMode !== 'high' && value.gazeMode !== 'medium' && value.gazeMode !== 'low') throw new Error('Неверный режим взгляда.');
    patch.gazeMode = value.gazeMode;
  }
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

export function validateProfileName(value: unknown): string {
  return text(value, 36, false);
}

function isLearnedWord(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{M}]{1,40}(?:[-'’][\p{L}\p{M}]{1,40})?$/u.test(value) && value.length <= 48;
}

export function validateLearnedWords(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > WORD_HISTORY_LIMIT || !value.every(isLearnedWord)) {
    throw new Error('Недопустимая история слов.');
  }
  return value.map((word) => word.normalize('NFC').toLowerCase());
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
    dwellOverrideMs: value.dwellOverrideMs ?? DEFAULT_SETTINGS.dwellOverrideMs,
    sensitivity: value.sensitivity ?? DEFAULT_SETTINGS.sensitivity,
    // Older profiles used the previous filter by default. Keep the explicit choice once a preset has been stored.
    trackingAlgorithm: value.trackingPreset === undefined ? DEFAULT_SETTINGS.trackingAlgorithm : value.trackingAlgorithm ?? DEFAULT_SETTINGS.trackingAlgorithm,
    trackingPreset: value.trackingPreset ?? DEFAULT_SETTINGS.trackingPreset,
    showGazeCursor: value.showGazeCursor ?? DEFAULT_SETTINGS.showGazeCursor,
    gazeMode: value.gazeMode ?? DEFAULT_SETTINGS.gazeMode,
    language: value.language ?? DEFAULT_SETTINGS.language,
    speech: value.speech,
    fullscreen: value.fullscreen,
    autostart: value.autostart,
    theme: value.theme ?? DEFAULT_SETTINGS.theme,
    tutorialSeen: value.tutorialSeen ?? DEFAULT_SETTINGS.tutorialSeen,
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
    phraseHistory: Array.isArray(value.phraseHistory)
      ? value.phraseHistory.slice(-HISTORY_LIMIT).filter((id: unknown): id is string =>
        typeof id === 'string' && /^(preset|custom):.{1,100}$/u.test(id))
      : [],
    wordHistory: Array.isArray(value.wordHistory) ? value.wordHistory.slice(-WORD_HISTORY_LIMIT).filter(isLearnedWord) : [],
    analytics: Array.isArray(value.analytics) ? value.analytics.slice(-ANALYTICS_HISTORY_LIMIT)
      .flatMap((entry: unknown) => validateAnalyticsRun(entry) ?? []) : [],
    calibration,
    telegram: {
      configured: false,
      chatId: telegram.chatId,
      recipientName: telegram.recipientName,
      message: telegram.message,
    },
  };
}
