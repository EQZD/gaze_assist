import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, NotificationResult } from '../../electron/contracts';
import { categories, mainPhrases, phrases, suggestedPhrases, type PhraseCategory } from './phrases';
import { russianVoices, SpeechService } from './speech';

type Screen = 'home' | 'categories' | 'phrases' | 'help' | 'exit' | 'settings' | 'paused';
type SettingsPage = 'access' | 'speech' | 'telegram' | 'phrases';

export type BoardProps = {
  settings: AppSettings;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onSettingsUpdated: (settings: AppSettings) => void;
  onRecalibrate: () => void;
  onDiagnostics: () => void;
  onCameraCheck: () => void;
  trackingReady: boolean;
  cameraLabel: string;
  cameras: { deviceId: string; label: string }[];
  gazePaused: boolean;
  onPauseChange: (paused: boolean) => void;
};

type TileProps = {
  id: string;
  label: string;
  icon?: string;
  tone?: 'default' | 'coral' | 'teal' | 'sky' | 'gold';
  detail?: string;
  className?: string;
  onClick: () => void;
  disabled?: boolean;
};

function Tile({ id, label, icon, tone = 'default', detail, className = '', onClick, disabled }: TileProps) {
  return (
    <button
      type="button"
      data-gaze-id={id}
      className={`aac-tile aac-tile--${tone} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <span className="aac-tile__icon" aria-hidden="true">{icon}</span>}
      <span className="aac-tile__copy">
        <span className="aac-tile__label">{label}</span>
        {detail && <span className="aac-tile__detail">{detail}</span>}
      </span>
      <span className="aac-tile__dwell" aria-hidden="true" />
    </button>
  );
}

function messageForNotification(result: NotificationResult): string {
  return result.message || (result.ok ? 'Telegram подтвердил отправку.' : 'Не удалось отправить сообщение.');
}

export default function Board({
  settings, onSaveSettings, onSettingsUpdated, onRecalibrate, onDiagnostics, onCameraCheck,
  trackingReady, cameraLabel, cameras, gazePaused, onPauseChange,
}: BoardProps) {
  const [screen, setScreen] = useState<Screen>('home');
  const [category, setCategory] = useState<PhraseCategory>('Основное');
  const [page, setPage] = useState(0);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('access');
  const [lastPhrase, setLastPhrase] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [notificationStatus, setNotificationStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [phraseDraft, setPhraseDraft] = useState('');
  const [editingPhrase, setEditingPhrase] = useState<number | null>(null);
  const [customPage, setCustomPage] = useState(0);
  const [tokenDraft, setTokenDraft] = useState('');
  const [chatIdDraft, setChatIdDraft] = useState(settings.telegram.chatId);
  const [recipientDraft, setRecipientDraft] = useState(settings.telegram.recipientName);
  const [messageDraft, setMessageDraft] = useState(settings.telegram.message);
  const speech = useRef<SpeechService | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    speech.current = new SpeechService(window.speechSynthesis);
    const updateVoices = () => setVoices(russianVoices(window.speechSynthesis));
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      speech.current?.stop();
      speech.current = null;
    };
  }, []);

  useEffect(() => {
    if (gazePaused) setScreen('paused');
    else if (screen === 'paused') setScreen('home');
  }, [gazePaused, screen]);

  useEffect(() => {
    if (screen !== 'settings' || settingsPage !== 'telegram') setTokenDraft('');
  }, [screen, settingsPage]);

  const speak = useCallback((text: string) => {
    setLastPhrase(text);
    setSpeechError('');
    if (!speech.current) {
      setSpeechError('Озвучивание недоступно. Фраза показана на экране.');
      return;
    }
    speech.current.speak(text, settings.speech, setSpeechError);
  }, [settings.speech]);

  const activatePhrase = (text: string) => {
    if (text === 'Позвать помощь') {
      setNotificationStatus('');
      setScreen('help');
      return;
    }
    speak(text);
  };

  const savePatch = useCallback(async (patch: Partial<AppSettings>) => {
    try {
      await onSaveSettings(patch);
      setNotificationStatus('Настройки сохранены.');
    } catch {
      setNotificationStatus('Не удалось сохранить настройки. Повторите попытку.');
    }
  }, [onSaveSettings]);

  const allCategoryPhrases = useMemo(() => {
    const predefined = phrases.filter((phrase) => phrase.category === category);
    return category === 'Общение'
      ? [...predefined, ...settings.customPhrases.map((text) => ({ text, category: 'Общение' as const, icon: '❞' }))]
      : predefined;
  }, [category, settings.customPhrases]);
  const pages = Math.max(1, Math.ceil(allCategoryPhrases.length / 8));
  const visiblePhrases = allCategoryPhrases.slice(page * 8, page * 8 + 8);
  const customPages = Math.max(1, Math.ceil(settings.customPhrases.length / 5));

  const sendHelp = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotificationStatus('Отправляем уведомление…');
    speak('Позвать помощь');
    try {
      const result = await window.gaze.sendHelpNotification();
      setNotificationStatus(messageForNotification(result));
    } catch {
      setNotificationStatus('Не удалось отправить сообщение. Проверьте интернет и настройки Telegram.');
    } finally {
      busyRef.current = false;
      setBusy(false);
      setScreen('home');
    }
  };

  const sendTest = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotificationStatus('Отправляем проверочное сообщение…');
    try {
      const result = await window.gaze.sendTestNotification();
      setNotificationStatus(messageForNotification(result));
    } catch {
      setNotificationStatus('Проверочное сообщение не отправлено.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const saveTelegram = async () => {
    try {
      const updated = await window.gaze.saveTelegram({
        botToken: tokenDraft || undefined,
        chatId: chatIdDraft.trim(),
        recipientName: recipientDraft.trim(),
        message: messageDraft.trim(),
      });
      onSettingsUpdated(updated);
      setTokenDraft('');
      setNotificationStatus('Настройки Telegram сохранены.');
    } catch (error) {
      setNotificationStatus(error instanceof Error ? error.message : 'Проверьте данные Telegram.');
    }
  };

  const clearTelegramToken = async () => {
    try {
      const updated = await window.gaze.saveTelegram({
        botToken: '',
        chatId: chatIdDraft.trim(),
        recipientName: recipientDraft.trim(),
        message: messageDraft.trim(),
      });
      onSettingsUpdated(updated);
      setTokenDraft('');
      setNotificationStatus('Токен удалён.');
    } catch {
      setNotificationStatus('Не удалось удалить токен.');
    }
  };

  const saveCustomPhrase = async () => {
    const text = phraseDraft.trim();
    if (!text || text.length > 100) {
      setNotificationStatus('Введите фразу длиной от 1 до 100 символов.');
      return;
    }
    const next = [...settings.customPhrases];
    if (editingPhrase === null) next.push(text);
    else next[editingPhrase] = text;
    try {
      const updated = await window.gaze.saveCustomPhrases(next);
      onSettingsUpdated(updated);
      setPhraseDraft('');
      setEditingPhrase(null);
      setNotificationStatus('Фраза сохранена.');
    } catch {
      setNotificationStatus('Не удалось сохранить фразу.');
    }
  };

  const deleteCustomPhrase = async (index: number) => {
    try {
      const updated = await window.gaze.saveCustomPhrases(settings.customPhrases.filter((_, itemIndex) => itemIndex !== index));
      onSettingsUpdated(updated);
      setNotificationStatus('Фраза удалена.');
      setCustomPage((value) => Math.min(value, Math.max(0, Math.ceil(updated.customPhrases.length / 5) - 1)));
    } catch {
      setNotificationStatus('Не удалось удалить фразу.');
    }
  };

  const toggleFullscreen = async () => {
    try {
      onSettingsUpdated(await window.gaze.setFullscreen(!settings.fullscreen));
      setNotificationStatus('Режим окна сохранён.');
    } catch {
      setNotificationStatus('Не удалось изменить режим окна.');
    }
  };

  const toggleAutostart = async () => {
    try {
      onSettingsUpdated(await window.gaze.setAutostart(!settings.autostart));
      setNotificationStatus('Настройка автозапуска сохранена.');
    } catch {
      setNotificationStatus('Не удалось изменить автозапуск.');
    }
  };

  const nextCamera = () => {
    if (cameras.length === 0) return;
    const current = cameras.findIndex((camera) => camera.deviceId === settings.cameraId);
    void savePatch({ cameraId: cameras[(current + 1) % cameras.length].deviceId });
  };

  const nextVoice = () => {
    if (voices.length === 0) return;
    const current = voices.findIndex((voice) => voice.voiceURI === settings.speech.voiceURI);
    void savePatch({ speech: { ...settings.speech, voiceURI: voices[(current + 1) % voices.length].voiceURI } });
  };

  const navigateHome = () => { setScreen('home'); setPage(0); };
  const navigateBack = () => {
    if (screen === 'phrases') { setScreen('categories'); setPage(0); }
    else navigateHome();
  };

  if (screen === 'paused') {
    return (
      <main className="aac-shell aac-shell--paused">
        <div className="aac-pause-mark" aria-hidden="true">Ⅱ</div>
        <h1>Управление взглядом на паузе</h1>
        <p>Продолжить можно взглядом, мышью или клавиатурой.</p>
        <Tile id="resume-gaze" label="Продолжить" icon="▶" tone="teal" className="aac-resume" onClick={() => { onPauseChange(false); setScreen('home'); }} />
      </main>
    );
  }

  return (
    <main className="aac-shell">
      <header className="aac-header">
        <div className="aac-brand">
          <span className="aac-brand__mark" aria-hidden="true">◉</span>
          <span>Gaze Assistant</span>
        </div>
        <div className="aac-header__status" role="status">
          <span className={`aac-status-dot ${trackingReady ? 'aac-status-dot--ready' : ''}`} />
          <span>{trackingReady ? 'Взгляд активен' : cameraLabel}</span>
        </div>
        <div className="aac-header__telegram">
          <span className={`aac-status-dot ${settings.telegram.configured ? 'aac-status-dot--ready' : ''}`} />
          Telegram {settings.telegram.configured ? 'настроен' : 'не настроен'}
        </div>
      </header>

      <div className="aac-content">
        {screen === 'home' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">Панель общения</span><h1>Выберите фразу</h1></div>
            <span className="aac-heading-aside">Удерживайте взгляд на кнопке</span>
          </div>
          <div className="aac-grid aac-grid--home">
            {mainPhrases.map((phrase, index) => (
              <Tile key={phrase.text} id={`home-phrase-${index}`} label={phrase.text} icon={phrase.icon}
                tone={index === 2 ? 'coral' : index === 3 || index === 4 ? 'sky' : 'default'}
                onClick={() => activatePhrase(phrase.text)} />
            ))}
            <Tile id="home-help" label="Позвать помощь" icon="🔔" tone="coral"
              className="aac-help-tile" onClick={() => { setNotificationStatus(''); setScreen('help'); }} />
          </div>
          {lastPhrase && suggestedPhrases(lastPhrase).length > 0 && (
            <div className="aac-suggestions">
              <span>Следом можно сказать</span>
              {suggestedPhrases(lastPhrase).map((phrase, index) => (
                <button key={phrase.text} type="button" data-gaze-id={`suggest-${index}`}
                  className="aac-suggestion" onClick={() => activatePhrase(phrase.text)}>{phrase.text}</button>
              ))}
            </div>
          )}
        </>}

        {screen === 'categories' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">Все фразы</span><h1>Категории</h1></div>
            <span className="aac-heading-aside">Выберите подходящую тему</span>
          </div>
          <div className="aac-grid aac-grid--categories">
            {categories.map((item, index) => (
              <Tile key={item.name} id={`category-${index}`} label={item.name}
                detail={item.description} icon={item.icon} tone={index === 6 ? 'coral' : 'default'}
                onClick={() => { setCategory(item.name); setPage(0); setScreen('phrases'); }} />
            ))}
          </div>
        </>}

        {screen === 'phrases' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">Категории / {category}</span><h1>{category}</h1></div>
            <span className="aac-heading-aside">Страница {Math.min(page + 1, pages)} из {pages}</span>
          </div>
          <div className="aac-grid aac-grid--phrases">
            {visiblePhrases.map((phrase, index) => (
              <Tile key={`${phrase.text}-${index}`} id={`phrase-${category}-${page}-${index}`}
                label={phrase.text} icon={phrase.icon} onClick={() => activatePhrase(phrase.text)} />
            ))}
          </div>
          {pages > 1 && <div className="aac-pager">
            <Tile id="phrases-prev" label="Назад по фразам" icon="←"
              onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0} />
            <Tile id="phrases-next" label="Следующие фразы" icon="→"
              onClick={() => setPage((value) => Math.min(pages - 1, value + 1))} disabled={page >= pages - 1} />
          </div>}
        </>}

        {screen === 'help' && <div className="aac-help-screen">
          <div className="aac-help-screen__symbol" aria-hidden="true">🔔</div>
          <span className="aac-overline">Вызов помощи</span>
          <h1>Позвать помощь?</h1>
          <p>После подтверждения прозвучит фраза и будет отправлено сообщение в Telegram, если он настроен и доступен.</p>
          <div className="aac-help-actions">
            <Tile id="help-confirm" label={busy ? 'Отправляем…' : 'Подтвердить'} icon="✓" tone="coral"
              onClick={() => void sendHelp()} disabled={busy} />
            <Tile id="help-cancel" label="Отмена" icon="×" onClick={navigateHome} disabled={busy} />
          </div>
        </div>}

        {screen === 'exit' && <div className="aac-help-screen">
          <div className="aac-help-screen__symbol aac-help-screen__symbol--exit" aria-hidden="true">⏻</div>
          <span className="aac-overline">Завершение работы</span>
          <h1>Закрыть приложение?</h1>
          <div className="aac-help-actions">
            <Tile id="exit-confirm" label="Закрыть" icon="✓" tone="coral" onClick={() => window.gaze.quit()} />
            <Tile id="exit-cancel" label="Отмена" icon="×" onClick={navigateHome} />
          </div>
        </div>}

        {screen === 'settings' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">Для пользователя и помощника</span><h1>Настройки</h1></div>
          </div>
          <div className="aac-settings-tabs">
            {([['access', 'Управление'], ['speech', 'Озвучивание'], ['telegram', 'Telegram'], ['phrases', 'Мои фразы']] as [SettingsPage, string][]).map(([id, label]) => (
              <button key={id} type="button" data-gaze-id={`settings-tab-${id}`}
                className={`aac-tab ${settingsPage === id ? 'aac-tab--active' : ''}`}
                onClick={() => setSettingsPage(id)}>{label}</button>
            ))}
          </div>
          <div className="aac-settings-body">
            {settingsPage === 'access' && <div className="aac-settings-grid">
              <div className="aac-setting">
                <span className="aac-setting__label">Время удержания взгляда</span>
                <strong>{(settings.dwellMs / 1000).toFixed(1)} с</strong>
                <div className="aac-setting__actions">
                  <Tile id="dwell-down" label="− 0,5 с" onClick={() => void savePatch({ dwellMs: Math.max(500, settings.dwellMs - 500) })} disabled={settings.dwellMs <= 500} />
                  <Tile id="dwell-up" label="+ 0,5 с" onClick={() => void savePatch({ dwellMs: Math.min(5000, settings.dwellMs + 500) })} disabled={settings.dwellMs >= 5000} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">Камера</span>
                <strong className="aac-setting__value">{cameras.find((camera) => camera.deviceId === settings.cameraId)?.label || cameraLabel}</strong>
                <div className="aac-setting__actions">
                  <Tile id="camera-next" label="Сменить камеру" icon="↺" onClick={nextCamera} disabled={cameras.length === 0 || (cameras.length === 1 && cameras[0].deviceId === settings.cameraId)} />
                  <Tile id="camera-check" label="Проверить" icon="◉" onClick={onCameraCheck} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">Экран и запуск</span>
                <div className="aac-setting__actions">
                  <Tile id="fullscreen-toggle" label={`Полный экран: ${settings.fullscreen ? 'да' : 'нет'}`} onClick={() => void toggleFullscreen()} />
                  <Tile id="autostart-toggle" label={`Автозапуск: ${settings.autostart ? 'да' : 'нет'}`} onClick={() => void toggleAutostart()} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">Точность и состояние</span>
                <div className="aac-setting__actions">
                  <Tile id="recalibrate" label="Калибровка" icon="⊕" onClick={onRecalibrate} />
                  <Tile id="diagnostics" label="Диагностика" icon="▤" onClick={onDiagnostics} />
                </div>
              </div>
            </div>}
            {settingsPage === 'speech' && <div className="aac-settings-grid">
              <div className="aac-setting">
                <span className="aac-setting__label">Русский голос</span>
                <strong className="aac-setting__value">{voices.find((voice) => voice.voiceURI === settings.speech.voiceURI)?.name || voices[0]?.name || 'Не установлен'}</strong>
                <div className="aac-setting__actions">
                  <Tile id="voice-next" label="Другой голос" icon="❞" onClick={nextVoice} disabled={voices.length < 2} />
                  <Tile id="voice-preview" label="Проверить" icon="▶" onClick={() => speak('Здравствуйте. Проверка озвучивания.')} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">Скорость речи</span>
                <strong>{settings.speech.rate.toFixed(1)}×</strong>
                <div className="aac-setting__actions">
                  <Tile id="speech-slower" label="Медленнее" onClick={() => void savePatch({ speech: { ...settings.speech, rate: Math.max(0.5, +(settings.speech.rate - 0.1).toFixed(1)) } })} />
                  <Tile id="speech-faster" label="Быстрее" onClick={() => void savePatch({ speech: { ...settings.speech, rate: Math.min(2, +(settings.speech.rate + 0.1).toFixed(1)) } })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">Громкость</span>
                <strong>{Math.round(settings.speech.volume * 100)}%</strong>
                <div className="aac-setting__actions">
                  <Tile id="volume-down" label="Тише" onClick={() => void savePatch({ speech: { ...settings.speech, volume: Math.max(0, +(settings.speech.volume - 0.1).toFixed(1)) } })} />
                  <Tile id="volume-up" label="Громче" onClick={() => void savePatch({ speech: { ...settings.speech, volume: Math.min(1, +(settings.speech.volume + 0.1).toFixed(1)) } })} />
                </div>
              </div>
            </div>}
            {settingsPage === 'telegram' && <div className="aac-forms-grid">
              <div className="aac-form-card">
                <h2>Получатель</h2>
                <label>Имя<input value={recipientDraft} onChange={(event) => setRecipientDraft(event.target.value)} maxLength={80} /></label>
                <label>Chat ID<input value={chatIdDraft} onChange={(event) => setChatIdDraft(event.target.value)} maxLength={32} /></label>
                <label>Bot Token<input value={tokenDraft} onChange={(event) => setTokenDraft(event.target.value)} type="password"
                  autoComplete="off" placeholder={settings.telegram.configured ? 'Сохранён защищённо' : 'Вставьте токен'} /></label>
                {settings.telegram.configured && <button type="button" data-gaze-id="telegram-clear-token"
                  className="aac-clear-token" onClick={() => void clearTelegramToken()}>Удалить токен</button>}
              </div>
              <div className="aac-form-card">
                <h2>Сообщение</h2>
                <label>Текст уведомления<textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} maxLength={500} /></label>
                <div className="aac-form-actions">
                  <Tile id="telegram-save" label="Сохранить" icon="✓" tone="teal" onClick={() => void saveTelegram()} />
                  <Tile id="telegram-test" label="Тест отправки" icon="↗" onClick={() => void sendTest()} disabled={busy || !settings.telegram.configured} />
                </div>
              </div>
            </div>}
            {settingsPage === 'phrases' && <div className="aac-forms-grid">
              <div className="aac-form-card">
                <h2>{editingPhrase === null ? 'Новая фраза' : 'Редактирование'}</h2>
                <label>Текст фразы<input value={phraseDraft} onChange={(event) => setPhraseDraft(event.target.value)} maxLength={100} placeholder="Введите фразу" /></label>
                <div className="aac-form-actions">
                  <Tile id="custom-save" label="Сохранить" icon="✓" tone="teal" onClick={() => void saveCustomPhrase()} />
                  {editingPhrase !== null && <Tile id="custom-cancel" label="Отмена" onClick={() => { setEditingPhrase(null); setPhraseDraft(''); }} />}
                </div>
              </div>
              <div className="aac-form-card aac-custom-list">
                <h2>Сохранённые фразы</h2>
                {settings.customPhrases.length === 0 && <p>Добавленные фразы появятся в категории «Общение».</p>}
                {settings.customPhrases.slice(customPage * 5, customPage * 5 + 5).map((phrase, index) => {
                  const phraseIndex = customPage * 5 + index;
                  return <div className="aac-custom-row" key={`${phrase}-${phraseIndex}`}>
                    <span>{phrase}</span>
                    <button type="button" data-gaze-id={`custom-edit-${phraseIndex}`} onClick={() => { setEditingPhrase(phraseIndex); setPhraseDraft(phrase); }}>Изменить</button>
                    <button type="button" data-gaze-id={`custom-delete-${phraseIndex}`} onClick={() => void deleteCustomPhrase(phraseIndex)}>Удалить</button>
                  </div>;
                })}
                {customPages > 1 && <div className="aac-form-actions">
                  <Tile id="custom-prev" label="← Назад" onClick={() => setCustomPage((value) => Math.max(0, value - 1))} disabled={customPage === 0} />
                  <Tile id="custom-next" label="Далее →" onClick={() => setCustomPage((value) => Math.min(customPages - 1, value + 1))} disabled={customPage >= customPages - 1} />
                </div>}
              </div>
            </div>}
          </div>
        </>}
      </div>

      {screen !== 'help' && screen !== 'exit' && <div className="aac-last" aria-live="polite">
        <span className="aac-last__icon" aria-hidden="true">❞</span>
        <div>
          <span className="aac-last__caption">Последняя фраза</span>
          <strong>{lastPhrase || 'Выберите фразу на экране'}</strong>
        </div>
        {lastPhrase && <Tile id="repeat-last" label="Повторить" icon="↻" onClick={() => speak(lastPhrase)} />}
      </div>}
      {screen !== 'help' && screen !== 'exit' && <nav className="aac-nav" aria-label="Основные действия">
        {screen !== 'home' && <Tile id="nav-back" label="Назад" icon="←" onClick={navigateBack} />}
        <Tile id="nav-home" label="Главная" icon="⌂" onClick={navigateHome} />
        <Tile id="nav-categories" label="Все фразы" icon="▦" onClick={() => setScreen('categories')} />
        <Tile id="nav-settings" label="Настройки" icon="⚙" onClick={() => setScreen('settings')} />
        <Tile id="nav-pause" label="Пауза" icon="Ⅱ" onClick={() => { onPauseChange(true); setScreen('paused'); }} />
        <Tile id="nav-exit" label="Выход" icon="⏻" onClick={() => setScreen('exit')} />
      </nav>}
      {(speechError || notificationStatus) && <div className={`aac-toast ${speechError ? 'aac-toast--error' : ''}`} role="status">
        <div className="aac-toast__messages">
          {speechError && <span>{speechError}</span>}
          {notificationStatus && <span>{notificationStatus}</span>}
        </div>
        <button type="button" data-gaze-id="toast-close" onClick={() => { setSpeechError(''); setNotificationStatus(''); }} aria-label="Закрыть сообщение">×</button>
      </div>}
    </main>
  );
}
