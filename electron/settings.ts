import { safeStorage } from 'electron';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HISTORY_LIMIT } from './phraseHistory';
import { phrases } from './phraseCatalog';
import { validateCalibrationProfile } from './calibrationSchema';
import { validateAnalyticsRun } from './analyticsData';
import type { AppSettings, ProfileUpdate, TelegramInput } from './contracts';
import {
  ANALYTICS_HISTORY_LIMIT, DEFAULT_SETTINGS, WORD_HISTORY_LIMIT, validateLearnedWords, validatePhrases,
  validateProfileName, validateSettingsPatch, validateStoredSettings, validateTelegramInput,
} from './validation';

type ProfileSettings = Omit<AppSettings, 'cameraId' | 'telegram' | 'fullscreen' | 'autostart'>;
interface ProfileEntry {
  id: string;
  name: string;
  saved: ProfileSettings;
}

const MAX_PROFILES = 20;
const DEFAULT_ID = 'default';

function profileSettings(settings: AppSettings): ProfileSettings {
  const { cameraId, telegram, fullscreen, autostart, ...personal } = settings;
  return personal;
}

function defaultProfile(settings: AppSettings): ProfileEntry {
  return { id: DEFAULT_ID, name: 'Default', saved: profileSettings(settings) };
}

function readProfiles(value: unknown): ProfileEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ProfileEntry[] = [];
  for (const entry of value.slice(0, MAX_PROFILES)) {
    if (typeof entry?.id !== 'string' || !/^(default|[0-9a-f-]{36})$/u.test(entry.id) ||
      entries.some(({ id }) => id === entry.id) || !entry.saved || typeof entry.saved !== 'object') continue;
    try {
      const saved = validateStoredSettings({ ...DEFAULT_SETTINGS, ...entry.saved, trackingPreset: entry.saved.trackingPreset });
      entries.push({ id: entry.id, name: validateProfileName(entry.name), saved: profileSettings(saved) });
    } catch {
      // Keep usable profiles if an individual record is damaged.
    }
  }
  return entries;
}

interface StoredEnvelope {
  version: 2;
  settings: AppSettings;
  telegramToken: string;
  activeProfileId?: string;
  profiles?: ProfileEntry[];
}

async function atomicWrite(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function validCiphertext(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096) return false;
  if (value === '') return true;
  return value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/u.test(value) &&
    Buffer.from(value, 'base64').toString('base64') === value;
}

export class SettingsStore {
  private readonly settingsPath: string;
  private readonly oldSecretPath: string;
  private settings: AppSettings = structuredClone(DEFAULT_SETTINGS);
  private activeProfileId = DEFAULT_ID;
  private profiles: ProfileEntry[] = [defaultProfile(this.settings)];
  private token = '';
  private ciphertext = '';
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    directory: string,
    private readonly encryption: Pick<typeof safeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'> = safeStorage,
    private readonly write: (file: string, content: string) => Promise<void> = atomicWrite,
  ) {
    this.settingsPath = path.join(directory, 'settings.json');
    this.oldSecretPath = path.join(directory, 'telegram-token.bin');
  }

  private decrypt(ciphertext: string): string {
    if (!ciphertext || !this.encryption.isEncryptionAvailable()) return '';
    try {
      const token = this.encryption.decryptString(Buffer.from(ciphertext, 'base64'));
      validateTelegramInput({ botToken: token, chatId: '', recipientName: '', message: DEFAULT_SETTINGS.telegram.message });
      return token;
    } catch {
      return '';
    }
  }

  async load(): Promise<void> {
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.activeProfileId = DEFAULT_ID;
    this.profiles = [defaultProfile(this.settings)];
    this.token = '';
    this.ciphertext = '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.settingsPath, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') {
        await unlink(this.oldSecretPath).catch(() => undefined);
      }
      return;
    }

    try {
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        await unlink(this.oldSecretPath).catch(() => undefined);
        return;
      }
      const file = parsed as Record<string, unknown>;
      if (file.version === 2) {
        if (Object.keys(file).some((key) => !['version', 'settings', 'telegramToken', 'profiles', 'activeProfileId'].includes(key)) ||
          !validCiphertext(file.telegramToken)) {
          await unlink(this.oldSecretPath).catch(() => undefined);
          return;
        }
        const settings = validateStoredSettings(file.settings);
        const token = this.decrypt(file.telegramToken);
        this.settings = settings;
        const entries = readProfiles(file.profiles);
        if (entries.some(({ id }) => id === file.activeProfileId)) {
          this.activeProfileId = file.activeProfileId as string;
          this.profiles = entries;
        } else {
          this.profiles = [defaultProfile(settings), ...entries.filter(({ id }) => id !== DEFAULT_ID)].slice(0, MAX_PROFILES);
        }
        this.token = token;
        this.ciphertext = token ? file.telegramToken : '';
        // A migration can commit the envelope just before unlinking the old file.
        await unlink(this.oldSecretPath).catch(() => undefined);
        return;
      }

      // Version 1 stored settings and the encrypted token in separate files.
      const legacySettings = validateStoredSettings(file);
      const legacyCiphertext = await readFile(this.oldSecretPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      const token = validCiphertext(legacyCiphertext) ? this.decrypt(legacyCiphertext) : '';
      const ciphertext = token ? legacyCiphertext : '';
      this.profiles = [defaultProfile(legacySettings)];
      await this.writeEnvelope(legacySettings, ciphertext, this.profiles, DEFAULT_ID);
      this.settings = legacySettings;
      this.token = token;
      this.ciphertext = ciphertext;
      await unlink(this.oldSecretPath).catch(() => undefined);
    } catch {
      // Failed validation or migration must never expose a mismatched token and recipient.
      this.settings = structuredClone(DEFAULT_SETTINGS);
      this.activeProfileId = DEFAULT_ID;
      this.profiles = [defaultProfile(this.settings)];
      this.token = '';
      this.ciphertext = '';
    }
  }

  getSettings(): AppSettings {
    const result = structuredClone(this.settings);
    result.telegram.configured = Boolean(this.token && result.telegram.chatId);
    return result;
  }

  getToken(): string {
    return this.token;
  }

  getProfiles(): ProfileUpdate {
    return {
      activeId: this.activeProfileId,
      profiles: this.profiles.map(({ id, name }) => ({ id, name })),
      settings: this.getSettings(),
    };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.pending.then(operation, operation);
    this.pending = next.catch(() => undefined);
    return next;
  }

  private async writeEnvelope(settings: AppSettings, ciphertext: string, profiles: ProfileEntry[], activeProfileId: string): Promise<void> {
    const persisted = structuredClone(settings);
    persisted.telegram.configured = false;
    const envelope: StoredEnvelope = { version: 2, settings: persisted, telegramToken: ciphertext, profiles, activeProfileId };
    await this.write(this.settingsPath, JSON.stringify(envelope, null, 2));
  }

  private async commit(settings: AppSettings, ciphertext = this.ciphertext, token = this.token,
    profiles = this.profiles, activeProfileId = this.activeProfileId): Promise<AppSettings> {
    const updated = profiles.map((profile) => profile.id === activeProfileId
      ? { ...profile, saved: profileSettings(settings) } : profile);
    await this.writeEnvelope(settings, ciphertext, updated, activeProfileId);
    this.settings = settings;
    this.profiles = updated;
    this.activeProfileId = activeProfileId;
    this.ciphertext = ciphertext;
    this.token = token;
    await unlink(this.oldSecretPath).catch(() => undefined);
    return this.getSettings();
  }

  createProfile(value: unknown): Promise<ProfileUpdate> {
    const name = validateProfileName(value);
    return this.enqueue(async () => {
      if (this.profiles.length >= MAX_PROFILES) throw new Error('Достигнут предел числа профилей.');
      const fresh = { ...structuredClone(profileSettings(DEFAULT_SETTINGS)), language: this.settings.language };
      const entry = { id: randomUUID(), name, saved: fresh };
      await this.commit({ ...this.settings, ...fresh }, this.ciphertext, this.token, [...this.profiles, entry], entry.id);
      return this.getProfiles();
    });
  }

  switchProfile(value: unknown): Promise<ProfileUpdate> {
    return this.enqueue(async () => {
      const entry = this.profiles.find(({ id }) => id === value);
      if (!entry) throw new Error('Профиль не найден.');
      if (entry.id !== this.activeProfileId) {
        await this.commit({ ...this.settings, ...entry.saved }, this.ciphertext, this.token, this.profiles, entry.id);
      }
      return this.getProfiles();
    });
  }

  deleteProfile(value: unknown): Promise<ProfileUpdate> {
    return this.enqueue(async () => {
      const others = this.profiles.filter(({ id }) => id !== value);
      if (!others.length || others.length === this.profiles.length) throw new Error('Не удалось удалить профиль.');
      const fallback = others[0];
      const removingActive = value === this.activeProfileId;
      await this.commit(removingActive ? { ...this.settings, ...fallback.saved } : this.settings,
        this.ciphertext, this.token, others, removingActive ? fallback.id : this.activeProfileId);
      return this.getProfiles();
    });
  }

  async rememberWords(value: unknown): Promise<string[]> {
    const learned = validateLearnedWords(value);
    return (await this.enqueue(() => this.commit({ ...this.settings,
      wordHistory: [...this.settings.wordHistory, ...learned].slice(-WORD_HISTORY_LIMIT),
    }))).wordHistory;
  }

  async saveAnalytics(value: unknown): Promise<AppSettings['analytics']> {
    const run = validateAnalyticsRun(value);
    if (!run) throw new Error('Недопустимый результат теста.');
    return (await this.enqueue(() => this.commit({ ...this.settings,
      analytics: [...this.settings.analytics, run].slice(-ANALYTICS_HISTORY_LIMIT),
    }))).analytics;
  }

  saveSettings(patch: unknown): Promise<AppSettings> {
    const valid = validateSettingsPatch(patch);
    return this.enqueue(() => this.commit({ ...this.settings, ...valid }));
  }

  saveCalibration(value: unknown): Promise<AppSettings> {
    const calibration = validateCalibrationProfile(value);
    if (value !== null && !calibration) throw new Error('Недопустимая калибровка.');
    return this.enqueue(() => this.commit({ ...this.settings, calibration }));
  }

  saveCustomPhrases(value: unknown): Promise<AppSettings> {
    const customPhrases = validatePhrases(value);
    return this.enqueue(() => this.commit({ ...this.settings, customPhrases }));
  }

  async recordPhrase(id: unknown): Promise<string[]> {
    const saved = await this.enqueue(() => {
      if (typeof id !== 'string' || !(
        phrases.some(({ text }) => id === `preset:${text}`) ||
        this.settings.customPhrases.some((text) => id === `custom:${text}`)
      )) throw new Error('Неизвестная фраза.');
      return this.commit({ ...this.settings, phraseHistory: [...this.settings.phraseHistory, id].slice(-HISTORY_LIMIT) });
    });
    return saved.phraseHistory;
  }

  async clearPhraseHistory(): Promise<string[]> {
    return (await this.enqueue(() => this.commit({ ...this.settings, phraseHistory: [] }))).phraseHistory;
  }

  saveTelegram(value: unknown): Promise<AppSettings> {
    const input: TelegramInput = validateTelegramInput(value);
    return this.enqueue(async () => {
      let token = this.token;
      let ciphertext = this.ciphertext;
      if (input.botToken !== undefined) {
        if (input.botToken) {
          if (!this.encryption.isEncryptionAvailable()) throw new Error('Защищённое хранилище Windows недоступно. Токен не сохранён.');
          ciphertext = this.encryption.encryptString(input.botToken).toString('base64');
          token = input.botToken;
        } else {
          ciphertext = '';
          token = '';
        }
      }
      const next = {
        ...this.settings,
        telegram: {
          configured: Boolean(token && input.chatId),
          chatId: input.chatId,
          recipientName: input.recipientName,
          message: input.message,
        },
      };
      return this.commit(next, ciphertext, token);
    });
  }
}
