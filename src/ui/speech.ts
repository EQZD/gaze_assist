export type SpeechPreferences = { voiceURI: string; rate: number; volume: number };

export function russianVoices(synthesis: SpeechSynthesis): SpeechSynthesisVoice[] {
  return synthesis.getVoices().filter((voice) => /^ru(?:-|$)/i.test(voice.lang) && voice.localService === true);
}

export class SpeechService {
  private synthesis: SpeechSynthesis;
  private utterance: SpeechSynthesisUtterance | null = null;

  constructor(synthesis: SpeechSynthesis) {
    this.synthesis = synthesis;
  }

  speak(text: string, preferences: SpeechPreferences, onError: (message: string) => void): boolean {
    this.stop();
    const voices = russianVoices(this.synthesis);
    const voice = voices.find((candidate) => candidate.voiceURI === preferences.voiceURI) ?? voices[0];
    if (!voice) {
      onError('Локальный русский голос не найден. Установите русский голосовой пакет Windows. Фраза показана на экране.');
      return false;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ru-RU';
    utterance.voice = voice;
    utterance.rate = preferences.rate;
    utterance.volume = preferences.volume;
    utterance.onerror = () => {
      if (this.utterance === utterance) onError('Не удалось озвучить фразу. Она показана на экране.');
    };
    utterance.onend = () => {
      if (this.utterance === utterance) this.utterance = null;
    };
    this.utterance = utterance;
    this.synthesis.speak(utterance);
    return true;
  }

  stop(): void {
    this.synthesis.cancel();
    this.utterance = null;
  }
}
