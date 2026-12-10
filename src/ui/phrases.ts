export type PhraseCategory = 'Основное' | 'Самочувствие' | 'Еда и напитки' | 'Комфорт' | 'Эмоции' | 'Общение' | 'Помощь';

export type Phrase = {
  text: string;
  category: PhraseCategory;
  icon: string;
};

export const categories: { name: PhraseCategory; icon: string; description: string }[] = [
  { name: 'Основное', icon: '●', description: 'Короткие ответы' },
  { name: 'Самочувствие', icon: '✚', description: 'Как я себя чувствую' },
  { name: 'Еда и напитки', icon: '🍽', description: 'Когда я хочу есть или пить' },
  { name: 'Комфорт', icon: '🛏', description: 'Удобство и окружение' },
  { name: 'Эмоции', icon: '♡', description: 'Что я чувствую' },
  { name: 'Общение', icon: '❞', description: 'Разговор с близкими' },
  { name: 'Помощь', icon: '🔔', description: 'Обратиться за помощью' },
];

export const phrases: Phrase[] = [
  { text: 'Да', category: 'Основное', icon: '✓' },
  { text: 'Нет', category: 'Основное', icon: '×' },
  { text: 'Мне больно', category: 'Самочувствие', icon: '✚' },
  { text: 'Хочу пить', category: 'Еда и напитки', icon: '🥤' },
  { text: 'Хочу есть', category: 'Еда и напитки', icon: '🍽' },
  { text: 'Мне неудобно', category: 'Комфорт', icon: '🛏' },
  { text: 'Спасибо', category: 'Общение', icon: '♡' },
  { text: 'Хочу спать', category: 'Самочувствие', icon: '☾' },
  { text: 'Позвать близкого', category: 'Помощь', icon: '👤' },
  { text: 'Мне холодно', category: 'Комфорт', icon: '❄' },
  { text: 'Мне жарко', category: 'Комфорт', icon: '☼' },
  { text: 'Поменяйте моё положение', category: 'Комфорт', icon: '↺' },
  { text: 'Поправьте подушку', category: 'Комфорт', icon: '🛏' },
  { text: 'Хочу в туалет', category: 'Самочувствие', icon: '↗' },
  { text: 'Позовите врача', category: 'Помощь', icon: '✚' },
  { text: 'Включите свет', category: 'Комфорт', icon: '☼' },
  { text: 'Выключите свет', category: 'Комфорт', icon: '☾' },
  { text: 'Я устал', category: 'Самочувствие', icon: '◔' },
  { text: 'Хочу отдохнуть', category: 'Самочувствие', icon: '☾' },
  { text: 'Мне грустно', category: 'Эмоции', icon: '☹' },
  { text: 'Я рад', category: 'Эмоции', icon: '☺' },
  { text: 'Я волнуюсь', category: 'Эмоции', icon: '◇' },
  { text: 'Побудьте рядом', category: 'Общение', icon: '♡' },
  { text: 'Давайте поговорим', category: 'Общение', icon: '❞' },
  { text: 'Позовите медсестру', category: 'Помощь', icon: '✚' },
  { text: 'Позвать помощь', category: 'Помощь', icon: '🔔' },
];

export const mainPhrases = phrases.slice(0, 9);

const suggestionGroups: { matches: (text: string) => boolean; texts: string[] }[] = [
  {
    matches: (text) => text.startsWith('Хочу'),
    texts: ['Хочу пить', 'Хочу есть', 'Хочу спать', 'Хочу отдохнуть'],
  },
  {
    matches: (text) => text.startsWith('Мне'),
    texts: ['Мне больно', 'Мне холодно', 'Мне жарко', 'Мне неудобно'],
  },
  {
    matches: (text) => text.startsWith('Позвать') || text.startsWith('Позовите'),
    texts: ['Позовите врача', 'Позовите медсестру', 'Позвать близкого'],
  },
];

export function suggestedPhrases(lastPhrase: string): Phrase[] {
  const group = suggestionGroups.find(({ matches }) => matches(lastPhrase));
  if (!group) return [];
  return group.texts
    .filter((text) => text !== lastPhrase)
    .map((text) => phrases.find((phrase) => phrase.text === text))
    .filter((phrase): phrase is Phrase => phrase !== undefined)
    .slice(0, 3);
}
