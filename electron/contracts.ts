import type { CalibrationProfile } from './calibrationSchema';

export interface SpeechSettings {
  voiceURI: string;
  rate: number;
  volume: number;
}

export interface TelegramSettings {
  configured: boolean;
  chatId: string;
  recipientName: string;
  message: string;
}

export interface AppSettings {
  cameraId: string;
  dwellMs: number;
  speech: SpeechSettings;
  fullscreen: boolean;
  autostart: boolean;
  customPhrases: string[];
  calibration: CalibrationProfile | null;
  telegram: TelegramSettings;
}

export interface TelegramInput {
  botToken?: string;
  chatId: string;
  recipientName: string;
  message: string;
}

export interface NotificationResult {
  ok: boolean;
  message: string;
  retryAfterMs?: number;
}

export interface GazeDesktopAPI {
  getHealth(): Promise<{ ok: true; version: string }>;
  getSettings(): Promise<AppSettings>;
  saveSettings(patch: Partial<Omit<AppSettings, 'calibration' | 'telegram' | 'customPhrases'>>): Promise<AppSettings>;
  saveCalibration(calibration: CalibrationProfile | null): Promise<AppSettings>;
  saveCustomPhrases(phrases: string[]): Promise<AppSettings>;
  saveTelegram(input: TelegramInput): Promise<AppSettings>;
  getPhrases(): Promise<string[]>;
  sendTestNotification(): Promise<NotificationResult>;
  sendHelpNotification(): Promise<NotificationResult>;
  setFullscreen(enabled: boolean): Promise<AppSettings>;
  setAutostart(enabled: boolean): Promise<AppSettings>;
  quit(): void;
}

declare global {
  interface Window {
    gaze: GazeDesktopAPI;
  }
}
