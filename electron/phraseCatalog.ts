export type PhraseCategory = 'Основное' | 'Самочувствие' | 'Еда и напитки' | 'Комфорт' | 'Эмоции' | 'Общение' | 'Помощь';

export interface Phrase {
  text: string;
  category: PhraseCategory;
  icon: string;
}

export const phrases: readonly Phrase[] = [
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
  { text: 'Не знаю', category: 'Основное', icon: '?' },
  { text: 'Подождите, пожалуйста', category: 'Основное', icon: '⌛' },
  { text: 'Кружится голова', category: 'Самочувствие', icon: '✚' },
  { text: 'Мне трудно дышать', category: 'Самочувствие', icon: '✚' },
  { text: 'Хочу воды', category: 'Еда и напитки', icon: '🥤' },
  { text: 'Я не хочу есть', category: 'Еда и напитки', icon: '🍽' },
  { text: 'Поправьте одеяло', category: 'Комфорт', icon: '🛏' },
  { text: 'Мне страшно', category: 'Эмоции', icon: '♡' },
  { text: 'Повторите, пожалуйста', category: 'Общение', icon: '↻' },
  { text: 'Помогите мне пересесть', category: 'Помощь', icon: '👤' },
];
