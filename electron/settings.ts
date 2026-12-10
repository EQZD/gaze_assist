import { safeStorage } from 'electron';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateCalibrationProfile } from './calibrationSchema';
import type { AppSettings, TelegramInput } from './contracts';
import { DEFAULT_SETTINGS, validatePhrases, validateSettingsPatch, validateStoredSettings, validateTelegramInput } from './validation';

interface StoredEnvelope {
  version: 2;
  settings: AppSettings;
  telegramToken: string;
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
        if (Object.keys(file).some((key) => !['version', 'settings', 'telegramToken'].includes(key)) ||
          !validCiphertext(file.telegramToken)) {
          await unlink(this.oldSecretPath).catch(() => undefined);
          return;
        }
        const settings = validateStoredSettings(file.settings);
        const token = this.decrypt(file.telegramToken);
        this.settings = settings;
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
      await this.writeEnvelope(legacySettings, ciphertext);
      this.settings = legacySettings;
      this.token = token;
      this.ciphertext = ciphertext;
      await unlink(this.oldSecretPath).catch(() => undefined);
    } catch {
      // Failed validation or migration must never expose a mismatched token and recipient.
      this.settings = structuredClone(DEFAULT_SETTINGS);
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

  private enqueue(operation: () => Promise<AppSettings>): Promise<AppSettings> {
    const next = this.pending.then(operation, operation);
    this.pending = next.catch(() => undefined);
    return next;
  }

  private async writeEnvelope(settings: AppSettings, ciphertext: string): Promise<void> {
    const persisted = structuredClone(settings);
    persisted.telegram.configured = false;
    const envelope: StoredEnvelope = { version: 2, settings: persisted, telegramToken: ciphertext };
    await this.write(this.settingsPath, JSON.stringify(envelope, null, 2));
  }

  private async commit(settings: AppSettings, ciphertext = this.ciphertext, token = this.token): Promise<AppSettings> {
    await this.writeEnvelope(settings, ciphertext);
    this.settings = settings;
    this.ciphertext = ciphertext;
    this.token = token;
    await unlink(this.oldSecretPath).catch(() => undefined);
    return this.getSettings();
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
