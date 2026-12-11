import type { Language, SpeechSettings } from '../../electron/contracts';
import { locales } from './locale';

export function russianVoices(synthesis: SpeechSynthesis): SpeechSynthesisVoice[] {
  return localVoices(synthesis, "RU");
}

export function localVoices(synthesis: SpeechSynthesis, language: Language): SpeechSynthesisVoice[] {
  const locale = locales[language].toLowerCase();
  const base = locale.split('-')[0];
  return synthesis.getVoices().filter((voice) => voice.localService && voice.lang.toLowerCase().split('-')[0] === base)
    .sort((a, b) => Number(b.lang.toLowerCase() === locale) - Number(a.lang.toLowerCase() === locale));
}

export function preferredVoice(voices: readonly SpeechSynthesisVoice[], voiceURI: string): SpeechSynthesisVoice | undefined {
  return voices.find((voice) => voice.voiceURI === voiceURI) ?? voices[0];
}

export class SpeechService {
  private synthesis: SpeechSynthesis;
  private utterance: SpeechSynthesisUtterance | null = null;

  constructor(synthesis: SpeechSynthesis) {
    this.synthesis = synthesis;
  }

  speak(text: string, preferences: SpeechSettings, onError: (message: string) => void, language: Language = "RU"): boolean {
    this.stop();
    const voice = preferredVoice(localVoices(this.synthesis, language), preferences.voiceURI);
    if (!voice) {
      onError(language === 'RU' ? 'Локальный русский голос не найден. Установите русский голосовой пакет Windows.' : 'Установите системный голос для выбранного языка.');
      return false;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voice.lang;
    utterance.voice = voice;
    utterance.rate = preferences.rate;
    utterance.volume = preferences.volume;
    utterance.onerror = () => {
      if (this.utterance !== utterance) return;
      this.utterance = null;
      onError('Не удалось озвучить фразу. Проверьте выбранный голос и настройки звука.');
    };
    utterance.onend = () => {
      if (this.utterance === utterance) this.utterance = null;
    };
    this.utterance = utterance;
    try {
      this.synthesis.speak(utterance);
      return true;
    } catch {
      this.utterance = null;
      onError('Не удалось запустить озвучивание.');
      return false;
    }
  }

  stop(): void {
    const wasSpeaking = this.utterance !== null;
    this.utterance = null;
    if (wasSpeaking) this.synthesis.cancel();
  }
}
