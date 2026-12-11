import type { Language } from '../../../electron/contracts';
import { predictNext } from '../../../electron/phraseHistory';

export const ALPHABETS: Record<Language, string> = {
  RU: 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
  KZ: 'АӘБВГҒДЕЁЖЗИЙКҚЛМНҢОӨПРСТУҰҮФХҺЦЧШЩЪЫІЬЭЮЯ',
  EN: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
};

export const SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', ',', '?', '!', ':', ';', '-', "'", '"', '(', ')', '/'];

const WORDS: Record<Language, string> = {
  RU: 'я ты мне меня мы вы он она это да нет хочу нужно пожалуйста спасибо помощь помогите позовите врача медсестру больно пить есть воды холодно жарко удобно спать сейчас позже домой хорошо плохо привет как дела где когда можно нельзя повторите еще',
  KZ: 'мен сен маған мені біз сіз ол бұл иә жоқ қалаймын керек өтінемін рақмет көмек көмектесіңіз дәрігер мейіргер ауырып су ішкім келеді тамақ суық ыстық ыңғайлы ұйықтау қазір кейін үйге жақсы жаман сәлем қалай қайда қашан болады болмайды қайталаңыз тағы',
  EN: 'i you me we they he she it yes no want need please thank help doctor nurse pain drink eat water cold hot comfortable sleep now later home good bad hello how where when can cannot repeat more am is are the a to my',
};

export function letterGroups(language: Language, size = 7): string[][] {
  const letters = Array.from(ALPHABETS[language]);
  const groups: string[][] = [];
  for (let i = 0; i < letters.length; i += size) groups.push(letters.slice(i, i + size));
  return groups;
}

export function wordsIn(text: string, language: Language): string[] {
  const expression = language === 'EN' ? /[a-z]+/giu : /[а-яёәғқңөұүһі]+/giu;
  return (text.match(expression) ?? []).map((word) => word.toLocaleLowerCase(language === 'KZ' ? 'kk' : language === 'RU' ? 'ru' : 'en'));
}

export function suggestions(text: string, language: Language, history: readonly string[]): string[] {
  const words = wordsIn(text, language);
  const trailingWord = /\p{L}$/u.test(text);
  const prefix = trailingWord ? (words.at(-1) ?? '') : '';
  const previous = trailingWord ? words.at(-2) : words.at(-1);
  const dictionary = new Set([...WORDS[language].split(' '), ...history.flatMap((entry) => wordsIn(entry, language))]);
  const candidates = [...dictionary].filter((word) => word.length > 1 && (!prefix || (word.startsWith(prefix) && word !== prefix)));
  const ranked = previous ? predictNext(history, previous, new Set(candidates)).map(({ id }) => id) : [];
  const frequency = (word: string) => history.reduce((count, entry) => count + (entry === word ? 1 : 0), 0);
  return [...new Set([...ranked, ...candidates.sort((a, b) => frequency(b) - frequency(a) || a.localeCompare(b))])].slice(0, 3);
}

export function acceptSuggestion(text: string, suggestion: string): string {
  const stem = text.replace(/\p{L}+$/u, '').trimEnd();
  return `${stem ? `${stem} ` : ''}${suggestion} `;
}
