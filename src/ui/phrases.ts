import { phrases, type Phrase, type PhraseCategory } from '../../electron/phraseCatalog';

export { phrases, type Phrase, type PhraseCategory } from '../../electron/phraseCatalog';

export const categories: { name: PhraseCategory; icon: string; description: string }[] = [
  { name: 'Основное', icon: '●', description: 'Короткие ответы' },
  { name: 'Самочувствие', icon: '✚', description: 'Как я себя чувствую' },
  { name: 'Еда и напитки', icon: '🍽', description: 'Когда я хочу есть или пить' },
  { name: 'Комфорт', icon: '🛏', description: 'Удобство и окружение' },
  { name: 'Эмоции', icon: '♡', description: 'Что я чувствую' },
  { name: 'Общение', icon: '❞', description: 'Разговор с близкими' },
  { name: 'Помощь', icon: '🔔', description: 'Обратиться за помощью' },
];

export const mainPhrases = phrases.slice(0, 9);

const suggestionGroups: { matches: (text: string) => boolean; texts: string[] }[] = [
  {
    matches: (text) => text === 'мне трудно дышать' || text === 'кружится голова',
    texts: ['Позовите врача', 'Позовите медсестру', 'Побудьте рядом'],
  },
  {
    matches: (text) => text === 'хочу в туалет',
    texts: ['Помогите мне пересесть', 'Позвать близкого', 'Побудьте рядом'],
  },
  {
    matches: (text) => /^хочу(?:\s|$)/u.test(text),
    texts: ['Хочу пить', 'Хочу есть', 'Хочу спать', 'Хочу отдохнуть'],
  },
  {
    matches: (text) => /^мне(?:\s|$)/u.test(text),
    texts: ['Мне больно', 'Мне холодно', 'Мне жарко', 'Мне неудобно'],
  },
  {
    matches: (text) => /^(?:позвать|позовите)(?:\s|$)/u.test(text),
    texts: ['Позовите врача', 'Позовите медсестру', 'Позвать близкого'],
  },
];

export function suggestedPhrases(lastPhrase: string): Phrase[] {
  const normalized = lastPhrase.trim().toLocaleLowerCase('ru');
  const group = suggestionGroups.find(({ matches }) => matches(normalized));
  if (!group) return [];
  return group.texts
    .filter((text) => text.toLocaleLowerCase('ru') !== normalized)
    .map((text) => phrases.find((phrase) => phrase.text === text))
    .filter((phrase): phrase is Phrase => phrase !== undefined)
    .slice(0, 3);
}
