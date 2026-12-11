import { useEffect, useRef, useState } from 'react';
import type { Language } from '../../../electron/contracts';
import { acceptSuggestion, letterGroups, suggestions, SYMBOLS, wordsIn } from './model';
import './keyboard.css';

export interface GazeKeyboardProps {
  language: Language;
  lowAccuracy: boolean;
  wordHistory: readonly string[];
  onRememberWords: (words: string[]) => void;
  onSpeak: (message: string, language: Language) => void;
  onBack: () => void;
}

const labels: Record<Language, Record<string, string>> = {
  RU: { title: 'Клавиатура', hint: 'Введите сообщение', back: 'Назад', letters: 'Буквы', numbers: 'Цифры и знаки', space: 'Пробел', delete: 'Стереть', clear: 'Очистить', confirm: 'Подтвердить очистку', cancel: 'Отмена', speak: 'Произнести', case: 'Регистр', next: 'Далее', previous: 'Ранее', groups: 'Выберите группу', choose: 'Выберите букву', shift: 'Заглавные' },
  KZ: { title: 'Пернетақта', hint: 'Хабарлама жазыңыз', back: 'Артқа', letters: 'Әріптер', numbers: 'Сандар мен таңбалар', space: 'Бос орын', delete: 'Өшіру', clear: 'Тазалау', confirm: 'Тазалауды растау', cancel: 'Бас тарту', speak: 'Айту', case: 'Регистр', next: 'Келесі', previous: 'Алдыңғы', groups: 'Топты таңдаңыз', choose: 'Әріпті таңдаңыз', shift: 'Бас әріптер' },
  EN: { title: 'Keyboard', hint: 'Type a message', back: 'Back', letters: 'Letters', numbers: 'Numbers and signs', space: 'Space', delete: 'Delete', clear: 'Clear', confirm: 'Confirm clear', cancel: 'Cancel', speak: 'Speak', case: 'Case', next: 'Next', previous: 'Previous', groups: 'Choose a group', choose: 'Choose a letter', shift: 'Uppercase' },
};

export default function GazeKeyboard({ language, lowAccuracy, wordHistory, onRememberWords, onSpeak, onBack }: GazeKeyboardProps) {
  const [message, setMessage] = useState('');
  const [symbolMode, setSymbolMode] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [uppercase, setUppercase] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const t = labels[language];
  const symbolGroupSize = lowAccuracy ? 4 : 6;
  const groups = symbolMode ? Array.from({ length: Math.ceil(SYMBOLS.length / symbolGroupSize) },
    (_, index) => SYMBOLS.slice(index * symbolGroupSize, (index + 1) * symbolGroupSize)) : letterGroups(language, lowAccuracy ? 4 : 7);
  const characters = groups.flat();
  const pageSize = lowAccuracy ? 4 : 21;
  const pageCount = Math.ceil((lowAccuracy ? groups.length : characters.length) / pageSize);
  const showingGroups = lowAccuracy && selectedGroup === null;
  const shownCharacters = lowAccuracy ? groups[selectedGroup ?? -1] ?? [] : characters.slice(page * pageSize, (page + 1) * pageSize);
  const heading = t.title;
  const predictions = suggestions(message, language, wordHistory);

  useEffect(() => { setPage(0); setSelectedGroup(null); }, [language, lowAccuracy, symbolMode]);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);

  function type(value: string) {
    setConfirmClear(false);
    setMessage((current) => current + value);
    setSelectedGroup(null);
  }

  function speak() {
    const spoken = message.trim();
    if (!spoken) return;
    const words = wordsIn(spoken, language).filter((word) => word.length <= 48);
    if (words.length) onRememberWords(words.slice(-500));
    onSpeak(spoken, language);
  }

  function button(id: string, label: string, action: () => void, extra?: { disabled?: boolean; className?: string; title?: string }) {
    return <button key={id} type="button" data-gaze-id={`keyboard-${id}`} className={`keyboard-key ${extra?.className ?? ''}`}
      disabled={extra?.disabled} title={extra?.title} onClick={action}>{label}</button>;
  }

  return <section className="gaze-keyboard" aria-label={heading}>
    <div className="keyboard-heading">
      <h1 tabIndex={-1} ref={title}>{heading}</h1>
      <span>{showingGroups ? t.groups : t.choose}</span>
      {button('back', `← ${t.back}`, () => selectedGroup === null ? onBack() : setSelectedGroup(null))}
    </div>
    <textarea aria-label={t.hint} placeholder={t.hint} value={message} onChange={(event) => { setMessage(event.target.value); setConfirmClear(false); }} spellCheck lang={language === 'KZ' ? 'kk' : language === 'RU' ? 'ru' : 'en'} />
    <div className="keyboard-predictions">
      {predictions.map((word, index) => button(`prediction-${index}`, word, () => setMessage((current) => acceptSuggestion(current, word)), { className: 'keyboard-key--prediction' }))}
    </div>
    <div className="keyboard-toolbar">
      {button('letters', t.letters, () => { setSymbolMode(false); setSelectedGroup(null); }, { className: !symbolMode ? 'keyboard-key--selected' : '' })}
      {button('symbols', t.numbers, () => { setSymbolMode(true); setSelectedGroup(null); }, { className: symbolMode ? 'keyboard-key--selected' : '' })}
      {button('case', `${t.case}: ${uppercase ? 'ABC' : 'abc'}`, () => setUppercase(!uppercase), { className: uppercase ? 'keyboard-key--selected' : '' })}
    </div>
    <div className={`keyboard-grid ${showingGroups ? 'keyboard-grid--groups' : 'keyboard-grid--characters'} ${lowAccuracy ? 'keyboard-grid--low' : 'keyboard-grid--direct'}`}>
      {showingGroups ? groups.slice(page * pageSize, (page + 1) * pageSize).map((group, index) => {
        const actualIndex = page * pageSize + index;
        return button(`group-${actualIndex}`, group.join(' '), () => setSelectedGroup(actualIndex), { title: group.join(' ') });
      }) : shownCharacters.map((character) => {
        const label = symbolMode || uppercase ? character : character.toLocaleLowerCase(language === 'KZ' ? 'kk' : language === 'RU' ? 'ru' : 'en');
        return button(`char-${character.codePointAt(0)}`, label, () => type(label));
      })}
    </div>
    <div className="keyboard-actions">
      {pageCount > 1 && <>
        {button('previous', `← ${t.previous}`, () => setPage(page - 1), { disabled: selectedGroup !== null || page === 0 })}
        {button('next', `${t.next} →`, () => setPage(page + 1), { disabled: selectedGroup !== null || page >= pageCount - 1 })}
      </>}
      {button('space', `␣ ${t.space}`, () => type(' '))}
      {button('delete', `⌫ ${t.delete}`, () => { setConfirmClear(false); setMessage((current) => Array.from(current).slice(0, -1).join('')); })}
      {button('clear', confirmClear ? t.confirm : t.clear, () => { if (confirmClear) { setMessage(''); setConfirmClear(false); } else setConfirmClear(true); }, { disabled: !message, className: confirmClear ? 'keyboard-key--danger' : '' })}
      {confirmClear && button('cancel-clear', t.cancel, () => setConfirmClear(false))}
      {button('speak', `◖ ${t.speak}`, speak, { disabled: !message.trim(), className: 'keyboard-key--speak' })}
    </div>
  </section>;
}
