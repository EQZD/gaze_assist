import type { CalibrationProfile } from './calibrationSchema';
import type { GazeMode } from './gazeModes';
import type { AnalyticsRun } from './analyticsData';

export type Language = "RU" | "KZ" | "EN";
export type TrackingAlgorithm = 'standard' | 'adaptive';
export type TrackingPreset = 'stable' | 'balanced' | 'fast';
export type CalibrationPattern = 'five' | 'nine' | 'quick';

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
  dwellOverrideMs: number | null;
  sensitivity: number;
  trackingAlgorithm: TrackingAlgorithm;
  trackingPreset: TrackingPreset;
  showGazeCursor: boolean;
  gazeMode: GazeMode;
  language: Language;
  speech: SpeechSettings;
  fullscreen: boolean;
  autostart: boolean;
  customPhrases: string[];
  phraseHistory: string[];
  wordHistory: string[];
  analytics: AnalyticsRun[];
  theme: 'light' | 'dark';
  tutorialSeen: boolean;
  calibration: CalibrationProfile | null;
  telegram: TelegramSettings;
}

export type SettingsPatch = Partial<Omit<AppSettings,
  'calibration' | 'telegram' | 'customPhrases' | 'phraseHistory' | 'wordHistory' | 'analytics'>>;

export interface ProfileList {
  activeId: string;
  profiles: { id: string; name: string }[];
}

export interface ProfileUpdate extends ProfileList {
  settings: AppSettings;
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
  saveSettings(patch: SettingsPatch): Promise<AppSettings>;
  saveCalibration(calibration: CalibrationProfile | null): Promise<AppSettings>;
  saveCustomPhrases(phrases: string[]): Promise<AppSettings>;
  saveTelegram(input: TelegramInput): Promise<AppSettings>;
  getPhrases(): Promise<string[]>;
  recordPhrase(id: string): Promise<string[]>;
  clearPhraseHistory(): Promise<string[]>;
  rememberWords(words: string[]): Promise<string[]>;
  getProfiles(): Promise<ProfileUpdate>;
  createProfile(name: string): Promise<ProfileUpdate>;
  switchProfile(id: string): Promise<ProfileUpdate>;
  deleteProfile(id: string): Promise<ProfileUpdate>;
  saveAnalytics(run: AnalyticsRun): Promise<AnalyticsRun[]>;
  exportAnalytics(): Promise<boolean>;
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
