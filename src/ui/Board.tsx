import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, CalibrationPattern, Language, NotificationResult, ProfileList, ProfileUpdate, SettingsPatch, SpeechSettings, TrackingAlgorithm } from '../../electron/contracts';
import type { AnalyticsReading, AnalyticsRun } from '../../electron/analyticsData';
import { validatePhrases } from '../../electron/validation';
import { predictNext } from '../../electron/phraseHistory';
import { gazeModes, type GazeMode } from '../../electron/gazeModes';
import { categories, mainPhrases, phrases, suggestedPhrases, type Phrase, type PhraseCategory } from './phrases';
import { preferredVoice, localVoices, SpeechService } from './speech';
import { translate } from './locale';
import GazeKeyboard from './keyboard/GazeKeyboard';
import MedicalBoard from './medical/MedicalBoard';
import AnalyticsScreen from './analytics/AnalyticsScreen';
import Profiles from './Profiles';
import './tools.css';

type Screen = 'home' | 'categories' | 'phrases' | 'suggestions' | 'help' | 'exit' | 'settings' | 'mode' |
  'tools' | 'keyboard' | 'medical' | 'analytics' | 'profiles' | 'tutorial' | 'calibration';
type SettingsPage = 'access' | 'tracking' | 'speech' | 'telegram' | 'phrases' | 'language';
const CUSTOM_PHRASES_PER_PAGE = 4;
const phraseId = (phrase: Phrase & { custom?: boolean }) => `${phrase.custom ? "custom" : "preset"}:${phrase.text}`;
const MODE_LABELS = { high: 'Высокая точность', medium: 'Средняя точность', low: 'Низкая точность' };

export type BoardProps = {
  settings: AppSettings;
  suggestedMode: GazeMode | null;
  onModeConfirmed: () => void;
  onHistoryChange: (history: string[]) => void;
  onLearningUpdated: (value: Partial<Pick<AppSettings, 'wordHistory' | 'analytics'>>) => void;
  onSaveSettings: (patch: SettingsPatch) => Promise<void>;
  onSettingsUpdated: (settings: AppSettings) => void;
  onRecalibrate: (pattern: CalibrationPattern) => void;
  onDiagnostics: () => void;
  onCameraCheck: () => void;
  trackingReady: boolean;
  testTrackingReady: boolean;
  canQuickCalibrate: boolean;
  profileList: ProfileList;
  onProfileUpdate: (value: ProfileUpdate) => void;
  dwellMs: number;
  frameReading: AnalyticsReading | null;
  onSetTestAlgorithm: (algorithm: TrackingAlgorithm | null) => void;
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
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
};

function Tile({ id, label, icon, tone = 'default', detail, className = '', onClick, type = 'button', disabled }: TileProps) {
  return (
    <button
      type={type}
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
  settings, suggestedMode, onModeConfirmed, onHistoryChange, onLearningUpdated, onSaveSettings, onSettingsUpdated, onRecalibrate, onDiagnostics, onCameraCheck,
  trackingReady, testTrackingReady, canQuickCalibrate, cameraLabel, cameras, gazePaused, onPauseChange, profileList, onProfileUpdate,
  dwellMs, frameReading, onSetTestAlgorithm,
}: BoardProps) {
  const [screen, setScreen] = useState<Screen>(settings.tutorialSeen ? 'home' : 'tutorial');
  const [savingMode, setSavingMode] = useState(false);
  const [category, setCategory] = useState<PhraseCategory>('Основное');
  const [page, setPage] = useState(0);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('access');
  const [lastPhraseId, setLastPhraseId] = useState('');
  const [shownSuggestions, setShownSuggestions] = useState<Phrase[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [lastPhrase, setLastPhrase] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [notificationStatus, setNotificationStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [phraseDraft, setPhraseDraft] = useState('');
  const [editingPhrase, setEditingPhrase] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<string | null>(null);
  const [savingPhrases, setSavingPhrases] = useState(false);
  const [savingSpeech, setSavingSpeech] = useState(false);
  const [customPage, setCustomPage] = useState(0);
  const [tokenDraft, setTokenDraft] = useState('');
  const [chatIdDraft, setChatIdDraft] = useState(settings.telegram.chatId);
  const [recipientDraft, setRecipientDraft] = useState(settings.telegram.recipientName);
  const [messageDraft, setMessageDraft] = useState(settings.telegram.message);
  const speech = useRef<SpeechService | null>(null);
  const busyRef = useRef(false);
  const phraseWrite = useRef(false);
  const speechWrite = useRef(false);
  const screenTitle = useRef<HTMLHeadingElement>(null);
  const pausedTitle = useRef<HTMLHeadingElement>(null);
  const modeWrite = useRef(false);
  const mode = gazeModes[settings.gazeMode];
  const language = settings.language;
  const t = (text: string, ...values: (string | number)[]) => translate(language, text, ...values);
  const shownScreen = suggestedMode ? 'mode' : screen;
  const workspace = ['keyboard', 'medical', 'analytics', 'profiles'].includes(shownScreen);
  const standalone = workspace || ['tools', 'tutorial', 'calibration'].includes(shownScreen);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    speech.current = new SpeechService(window.speechSynthesis);
    const updateVoices = () => setVoices(localVoices(window.speechSynthesis, language));
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      speech.current?.stop();
      speech.current = null;
    };
  }, [language]);

  useEffect(() => {
    (gazePaused ? pausedTitle : screenTitle).current?.focus({ preventScroll: true });
  }, [shownScreen, gazePaused]);

  useEffect(() => {
    if (screen !== 'settings' || settingsPage !== 'telegram') setTokenDraft('');
    if (screen !== 'settings' || settingsPage !== 'phrases' || gazePaused) { setPendingDeletion(null); setConfirmClear(false); }
  }, [screen, settingsPage, gazePaused]);

  const speak = useCallback((text: string, remember = true, custom = false) => {
    if (remember) {
      setLastPhrase(text);
      if (custom) setLastPhraseId(`custom:${text}`);
    }
    setSpeechError('');
    if (!speech.current) {
      setSpeechError('Озвучивание недоступно.');
      return;
    }
    speech.current.speak(custom ? text : translate(language, text), settings.speech, setSpeechError, language);
  }, [settings.speech, language]);

  const speakMessage = (message: string, _language: Language) => speak(message, true, true);
  const rememberWords = (words: string[]) => {
    void window.gaze.rememberWords(words).then((wordHistory) => {
      onLearningUpdated({ wordHistory });
    }, () => setNotificationStatus('Не удалось сохранить историю.'));
  };
  const saveAnalytics = async (run: AnalyticsRun) => {
    onLearningUpdated({ analytics: await window.gaze.saveAnalytics(run) });
  };
  const exportAnalytics = async () => {
    try {
      if (await window.gaze.exportAnalytics()) setNotificationStatus('Отчёт CSV сохранён.');
    } catch {
      setNotificationStatus('Не удалось сохранить отчёт CSV.');
    }
  };

  const openHelp = () => { setNotificationStatus(''); setScreen('help'); };
  const record = (id: string) => {
    setLastPhraseId(id);
    void window.gaze.recordPhrase(id).then(onHistoryChange, () => setNotificationStatus('Не удалось сохранить историю.'));
  };
  const activatePhrase = (phrase: Phrase) => {
    if (phrase.category === 'Помощь' && phrase.text === 'Позвать помощь') openHelp();
    else { record(phraseId(phrase)); speak(phrase.text, true, phraseId(phrase).startsWith("custom:")); }
  };

  const savePatch = useCallback(async (patch: SettingsPatch) => {
    try {
      await onSaveSettings(patch);
      setNotificationStatus('Настройки сохранены.');
    } catch {
      setNotificationStatus('Не удалось сохранить настройки. Повторите попытку.');
    }
  }, [onSaveSettings]);

  const custom = useMemo(() => settings.customPhrases.map((text) => ({ text, category: 'Общение' as const, icon: '❞', custom: true })), [settings.customPhrases]);
  const allCategoryPhrases = useMemo(() => {
    const predefined = phrases.filter((phrase) => phrase.category === category);
    return category === 'Общение'
      ? [...predefined, ...custom]
      : predefined;
  }, [category, custom]);
  const phraseColumns = allCategoryPhrases.some((phrase) => phrase.text.length > 42) ? 2 : 4;
  const phrasesPerPage = phraseColumns * 2;
  const pages = Math.max(1, Math.ceil(allCategoryPhrases.length / phrasesPerPage));
  const currentPage = Math.min(page, pages - 1);
  const firstPhrase = currentPage * phrasesPerPage;
  const visiblePhrases = allCategoryPhrases.slice(firstPhrase, firstPhrase + phrasesPerPage);
  const phraseGrid = [
    'aac-grid aac-grid--phrases',
    phraseColumns === 2 ? 'aac-grid--wide-phrases' : '',
    visiblePhrases.length <= phraseColumns ? 'aac-grid--one-row' : '',
  ].join(' ');
  const customPages = Math.max(1, Math.ceil(settings.customPhrases.length / CUSTOM_PHRASES_PER_PAGE));
  const firstCustom = customPage * CUSTOM_PHRASES_PER_PAGE;
  const suggestions = useMemo(() => {
    const byId = new Map([...phrases, ...custom].map((phrase) => [phraseId(phrase), phrase]));
    const current = lastPhraseId || settings.phraseHistory.at(-1) || '';
    const ranked = predictNext(settings.phraseHistory, current, new Set(byId.keys())).map(({ id }) => byId.get(id)!);
    return [...ranked, ...suggestedPhrases(byId.get(current)?.text ?? '').filter((phrase) => !ranked.includes(phrase))].slice(0, 3);
  }, [custom, lastPhraseId, settings.phraseHistory]);
  const selectedVoice = preferredVoice(voices, settings.speech.voiceURI);

  const sendHelp = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotificationStatus('Отправляем уведомление…');
    speak('Позвать помощь');
    record('preset:Позвать помощь');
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
    setNotificationStatus('Проверяем подключение Telegram…');
    try {
      const result = await window.gaze.sendTestNotification();
      setNotificationStatus(messageForNotification(result));
    } catch {
      setNotificationStatus('Не удалось проверить подключение Telegram.');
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

  const persistPhrases = async (next: string[]): Promise<boolean> => {
    if (phraseWrite.current) return false;
    let valid: string[];
    try {
      valid = validatePhrases(next);
    } catch (error) {
      setNotificationStatus(error instanceof Error ? error.message : 'Проверьте текст фразы.');
      return false;
    }

    phraseWrite.current = true;
    setSavingPhrases(true);
    try {
      onSettingsUpdated(await window.gaze.saveCustomPhrases(valid));
      return true;
    } catch {
      setNotificationStatus('Не удалось сохранить изменения. Повторите попытку.');
      return false;
    } finally {
      phraseWrite.current = false;
      setSavingPhrases(false);
    }
  };

  const clearPhraseEditor = () => { setEditingPhrase(null); setPhraseDraft(''); };

  const saveCustomPhrase = async () => {
    const text = phraseDraft.trim();
    if (!text) { setNotificationStatus('Введите текст фразы.'); return; }
    const next = [...settings.customPhrases];
    if (editingPhrase === null) next.push(text);
    else {
      const index = next.indexOf(editingPhrase);
      if (index < 0) { setNotificationStatus('Эта фраза уже удалена.'); return; }
      next[index] = text;
    }
    if (!await persistPhrases(next)) return;
    if (editingPhrase === null) setCustomPage(Math.floor((next.length - 1) / CUSTOM_PHRASES_PER_PAGE));
    clearPhraseEditor();
    setPendingDeletion(null);
    setNotificationStatus('Фраза сохранена.');
  };

  const deleteCustomPhrase = async (text: string) => {
    if (pendingDeletion !== text) { setPendingDeletion(text); return; }
    const next = settings.customPhrases.filter((phrase) => phrase !== text);
    if (!await persistPhrases(next)) return;
    if (editingPhrase === text) clearPhraseEditor();
    setPendingDeletion(null);
    setCustomPage((value) => Math.min(value, Math.max(0, Math.ceil(next.length / CUSTOM_PHRASES_PER_PAGE) - 1)));
    setNotificationStatus('Фраза удалена.');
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

  const saveSpeech = async (patch: Partial<SpeechSettings>) => {
    if (speechWrite.current) return;
    speechWrite.current = true;
    setSavingSpeech(true);
    try {
      await savePatch({ speech: { ...settings.speech, ...patch } });
    } finally {
      speechWrite.current = false;
      setSavingSpeech(false);
    }
  };

  const nextVoice = () => {
    if (!selectedVoice || voices.length < 2) return;
    const current = voices.indexOf(selectedVoice);
    void saveSpeech({ voiceURI: voices[(current + 1) % voices.length].voiceURI });
  };

  const navigateHome = () => { setScreen('home'); setPage(0); };
  const navigateBack = () => {
    if (screen === 'phrases' || screen === 'suggestions') { setScreen('categories'); setPage(0); }
    else navigateHome();
  };
  const backToTools = () => setScreen('tools');
  const finishTutorial = async () => {
    await savePatch({ tutorialSeen: true });
    navigateHome();
  };
  const chooseMode = async (gazeMode: GazeMode) => {
    if (modeWrite.current) return;
    modeWrite.current = true;
    setSavingMode(true);
    try {
      await onSaveSettings({ gazeMode });
      onModeConfirmed();
      if (settings.tutorialSeen) navigateHome();
      else setScreen('tutorial');
    } catch {
      setNotificationStatus('Не удалось сохранить режим.');
    } finally {
      modeWrite.current = false;
      setSavingMode(false);
    }
  };

  const toast = (speechError || notificationStatus) && <div className={`aac-toast ${speechError ? 'aac-toast--error' : ''}`} role="status">
    <div className="aac-toast__messages">
      {speechError && <span>{t(speechError)}</span>}
      {notificationStatus && <span>{t(notificationStatus)}</span>}
    </div>
    <button type="button" data-gaze-id="toast-close" onClick={() => { setSpeechError(''); setNotificationStatus(''); }} aria-label={t('Закрыть сообщение')}>×</button>
  </div>;

  return <>
    {gazePaused && (
      <main className="aac-shell aac-shell--paused">
        <div className="aac-pause-mark" aria-hidden="true">Ⅱ</div>
        <h1 ref={pausedTitle} tabIndex={-1}>{t('Управление взглядом на паузе')}</h1>
        <p>{t('Продолжить можно взглядом, мышью или клавиатурой.')}</p>
        <Tile id="resume-gaze" label={t('Продолжить')} icon="▶" tone="teal" className="aac-resume" onClick={() => onPauseChange(false)} />
      </main>
    )}
    <div hidden={gazePaused}>
    <main className={`aac-shell aac-shell--${shownScreen}`}>
      <header className="aac-header">
        <div className="aac-brand">
          <span className="aac-brand__mark" aria-hidden="true">◉</span>
          <span>Gaze Assistant</span>
        </div>
        <div className="aac-header__status" role="status">
          <span className={`aac-status-dot ${trackingReady ? 'aac-status-dot--ready' : ''}`} />
          <span>{trackingReady ? t('Смотрите на кнопку до заполнения полосы') : cameraLabel}</span>
        </div>
        {!settings.showGazeCursor && <button type="button" className="aac-header__status" data-gaze-id="show-hidden-cursor"
          onClick={() => void savePatch({ showGazeCursor: true })}>{t('Показать указатель')}</button>}
        {shownScreen === 'help' && <div className="aac-header__telegram">
          <span className={`aac-status-dot ${settings.telegram.configured ? 'aac-status-dot--ready' : ''}`} />
          Telegram {t(settings.telegram.configured ? 'настроен' : 'не настроен')}
        </div>}
      </header>

      <div className="aac-content">
        {shownScreen === 'tools' && <>
          <div className="aac-page-heading"><h1 ref={screenTitle} tabIndex={-1}>{t('Инструменты')}</h1></div>
          <div className="aac-grid aac-grid--tools">
            <Tile id="tool-keyboard" label={t('Клавиатура')} icon="⌨" onClick={() => setScreen('keyboard')} />
            <Tile id="tool-medical" label={t('Медицинский режим')} icon="✚" tone="coral" onClick={() => setScreen('medical')} />
            <Tile id="tool-analytics" label={t('Тест точности')} icon="▥" onClick={() => setScreen('analytics')} />
            <Tile id="tool-profiles" label={t('Профили')} icon="◎" onClick={() => setScreen('profiles')} />
            <Tile id="tool-tutorial" label={t('Обучение')} icon="?" onClick={() => setScreen('tutorial')} />
          </div>
        </>}
        {shownScreen === 'keyboard' && <GazeKeyboard language={language} lowAccuracy={settings.gazeMode === 'low'}
          wordHistory={settings.wordHistory} onRememberWords={rememberWords} onSpeak={speakMessage} onBack={backToTools} />}
        {shownScreen === 'medical' && <MedicalBoard language={language} onSpeak={speakMessage} onBack={backToTools} />}
        {shownScreen === 'analytics' && <AnalyticsScreen language={language} onBack={backToTools} trackingReady={testTrackingReady}
          frameReading={frameReading} configuration={{ dwellMs, sensitivity: settings.sensitivity,
            trackingPreset: settings.trackingPreset, calibrationVersion: settings.calibration?.version ?? null,
            calibrationError: settings.calibration?.validationError ?? null, calibrationTimestamp: settings.calibration?.createdAt ?? null,
            deviceId: settings.calibration?.cameraId ?? null }}
          onSetAlgorithm={onSetTestAlgorithm} runs={settings.analytics} onSave={saveAnalytics} onExport={exportAnalytics} />}
        {shownScreen === 'profiles' && <Profiles language={language} list={profileList} onUpdate={onProfileUpdate} />}
        {shownScreen === 'tutorial' && <section className="tutorial-screen">
          <h1 ref={screenTitle} tabIndex={-1}>{t('Обучение')}</h1>
          <ol>
            <li>{t('Расположитесь напротив камеры и пройдите калибровку по точкам.')}</li>
            <li>{t('Смотрите на кнопку до заполнения полосы. Чтобы нажать её снова, сначала отведите взгляд.')}</li>
            <li>{t('Потренируйтесь на кнопке ниже. Можно также использовать мышь или Tab и Enter.')}</li>
          </ol>
          <Tile id="tutorial-practice" label={t('Попробовать выбор')} icon="◎" onClick={() => setNotificationStatus('Выбор сработал.')} />
          <Tile id="tutorial-done" label={t('К общению')} tone="teal" onClick={() => void finishTutorial()} />
        </section>}
        {shownScreen === 'calibration' && <>
          <div className="aac-page-heading"><h1 ref={screenTitle} tabIndex={-1}>{t('Калибровка')}</h1></div>
          <div className="aac-grid aac-grid--modes">
            <Tile id="calibration-five" label={t('5 точек')} onClick={() => onRecalibrate('five')} />
            <Tile id="calibration-nine" label={t('9 точек')} onClick={() => onRecalibrate('nine')} />
            <Tile id="calibration-quick" label={t('Быстрая калибровка')} disabled={!canQuickCalibrate} onClick={() => onRecalibrate('quick')} />
          </div>
        </>}
        {shownScreen === 'mode' && <>
          <div className="aac-page-heading"><div>
            <h1 ref={screenTitle} tabIndex={-1}>{t('Режим взгляда')}</h1>
          </div></div>
          <div className="aac-grid aac-grid--modes">
            {(Object.keys(gazeModes) as GazeMode[]).map((id) => <Tile key={id} id={`mode-${id}`}
              label={t(MODE_LABELS[id])} tone={suggestedMode === id ? 'teal' : 'default'}
              detail={t("{0} кнопок · {1} с", gazeModes[id].buttons, gazeModes[id].dwellMs / 1000) + (suggestedMode === id ? " · " + t("Рекомендуется") : "")}
              disabled={savingMode} onClick={() => void chooseMode(id)} />)}
          </div>
          {!suggestedMode && <Tile id="mode-back" label={t('Назад')} onClick={() => setScreen('settings')} />}
        </>}
        {shownScreen === 'home' && <>
          <h1 className="aac-visually-hidden" ref={screenTitle} tabIndex={-1}>{t('Выберите фразу')}</h1>
          <div className={`aac-grid aac-grid--home aac-grid--${settings.gazeMode}`}>
            {mainPhrases.slice(0, mode.buttons - 1).map((phrase, index) => (
              <Tile key={phrase.text} id={`home-phrase-${index}`} label={t(phrase.text)} icon={phrase.icon}
                tone={index === 2 ? 'coral' : index === 3 || index === 4 ? 'sky' : 'default'}
                onClick={() => activatePhrase(phrase)} />
            ))}
            <Tile id="home-help" label={t('Позвать помощь')} icon="🔔" tone="coral"
              className="aac-help-tile" onClick={openHelp} />
          </div>
        </>}

        {shownScreen === 'categories' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">{t('Все фразы')}</span><h1 ref={screenTitle} tabIndex={-1}>{t('Категории')}</h1></div>
            <span className="aac-heading-aside">{t('Выберите подходящую тему')}</span>
          </div>
          <div className="aac-grid aac-grid--categories">
            {categories.map((item, index) => (
              <Tile key={item.name} id={`category-${index}`} label={t(item.name)}
                detail={t(item.description)} icon={item.icon} tone={index === 6 ? 'coral' : 'default'}
                onClick={() => { setCategory(item.name); setPage(0); setScreen('phrases'); }} />
            ))}
            <Tile id="category-suggestions" label={t('Подсказки')} detail={t('Фразы после последнего выбора')} icon="✦"
              onClick={() => { setShownSuggestions(suggestions); setScreen('suggestions'); }} />
          </div>
        </>}

        {shownScreen === 'suggestions' && <>
          <div className="aac-page-heading"><h1 ref={screenTitle} tabIndex={-1}>{t('Подсказки')}</h1></div>
          <div className="aac-grid aac-grid--suggestions">
            {[0, 1, 2].map((index) => {
              const phrase = shownSuggestions[index];
              return <Tile key={index} id={`suggest-${index}`}
                label={phrase ? (phraseId(phrase).startsWith('custom:') ? phrase.text : t(phrase.text)) : t('Нет подсказки')}
                icon={phrase?.icon} disabled={!phrase} onClick={phrase ? () => activatePhrase(phrase) : undefined} />;
            })}
            <Tile id="suggest-refresh" label={t('Обновить подсказки')} icon="↻" onClick={() => setShownSuggestions(suggestions)} />
          </div>
        </>}

        {shownScreen === 'phrases' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">{t('Все фразы')}</span><h1 ref={screenTitle} tabIndex={-1}>{t(category)}</h1></div>
            {pages > 1 && <span className="aac-heading-aside" aria-live="polite">{t("Страница {0} из {1}", currentPage + 1, pages)}</span>}
          </div>
          <div className={phraseGrid}>
            {visiblePhrases.map((phrase, index) => (
              <Tile key={`${phrase.text}-${index}`} id={`phrase-${category}-${currentPage}-${index}`}
                label={phraseId(phrase).startsWith("custom:") ? phrase.text : t(phrase.text)} icon={phrase.icon} onClick={() => activatePhrase(phrase)} />
            ))}
          </div>
          {pages > 1 && <div className="aac-pager">
            <Tile id="phrases-prev" label={t('Назад по фразам')} icon="←"
              onClick={() => setPage(currentPage - 1)} disabled={currentPage === 0} />
            <Tile id="phrases-next" label={t('Следующие фразы')} icon="→"
              onClick={() => setPage(currentPage + 1)} disabled={currentPage >= pages - 1} />
          </div>}
        </>}
        {shownScreen === 'help' && <div className="aac-help-screen">
          <div className="aac-help-screen__symbol" aria-hidden="true">🔔</div>
          <span className="aac-overline">{t('Вызов помощи')}</span>
          <h1 ref={screenTitle} tabIndex={-1}>{t('Позвать помощь?')}</h1>
          <p>{t('После подтверждения прозвучит фраза и будет отправлено сообщение в Telegram, если он настроен и доступен.')}</p>
          <div className="aac-help-actions">
            <Tile id="help-confirm" label={t(busy ? 'Отправляем…' : 'Подтвердить')} icon="✓" tone="coral"
              onClick={() => void sendHelp()} disabled={busy} />
            <Tile id="help-cancel" label={t('Отмена')} icon="×" onClick={navigateHome} disabled={busy} />
          </div>
        </div>}

        {shownScreen === 'exit' && <div className="aac-help-screen">
          <div className="aac-help-screen__symbol aac-help-screen__symbol--exit" aria-hidden="true">⏻</div>
          <span className="aac-overline">{t('Завершение работы')}</span>
          <h1 ref={screenTitle} tabIndex={-1}>{t('Закрыть приложение?')}</h1>
          <div className="aac-help-actions">
            <Tile id="exit-confirm" label={t('Закрыть')} icon="✓" tone="coral" onClick={() => window.gaze.quit()} />
            <Tile id="exit-cancel" label={t('Отмена')} icon="×" onClick={navigateHome} />
          </div>
        </div>}

        {shownScreen === 'settings' && <>
          <div className="aac-page-heading">
            <div><span className="aac-overline">{t('Для пользователя и помощника')}</span><h1 ref={screenTitle} tabIndex={-1}>{t('Настройки')}</h1></div>
          </div>
          <div className="aac-settings-tabs">
            {([['access', 'Управление'], ['tracking', 'Трекинг'], ['speech', 'Озвучивание'], ['telegram', 'Telegram'], ['phrases', 'Мои фразы'], ['language', 'Язык']] as [SettingsPage, string][]).map(([id, label]) => (
              <button key={id} type="button" data-gaze-id={`settings-tab-${id}`}
                className={`aac-tab ${settingsPage === id ? 'aac-tab--active' : ''}`}
                aria-pressed={settingsPage === id}
                onClick={() => setSettingsPage(id)}>{t(label)}</button>
            ))}
          </div>
          <div className="aac-settings-body">
            {settingsPage === 'access' && <div className="aac-settings-grid">
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Режим взгляда')}</span>
                <strong>{t(MODE_LABELS[settings.gazeMode])}</strong>
                <div className="aac-setting__actions">
                  <Tile id="change-mode" label={t('Изменить режим')} onClick={() => setScreen('mode')} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Камера')}</span>
                <strong className="aac-setting__value">{cameras.find((camera) => camera.deviceId === settings.cameraId)?.label || cameraLabel}</strong>
                <div className="aac-setting__actions">
                  <Tile id="camera-next" label={t('Сменить камеру')} icon="↺" onClick={nextCamera} disabled={cameras.length === 0 || (cameras.length === 1 && cameras[0].deviceId === settings.cameraId)} />
                  <Tile id="camera-check" label={t('Проверить')} icon="◉" onClick={onCameraCheck} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Экран и запуск')}</span>
                <div className="aac-setting__actions">
                  <Tile id="fullscreen-toggle" label={`${t('Полный экран')} · ${t(settings.fullscreen ? 'Да' : 'Нет')}`} onClick={() => void toggleFullscreen()} />
                  <Tile id="autostart-toggle" label={`${t('Автозапуск')} · ${t(settings.autostart ? 'Да' : 'Нет')}`} onClick={() => void toggleAutostart()} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Оформление и обучение')}</span>
                <div className="aac-setting__actions">
                  <Tile id="theme-toggle" label={t(settings.theme === 'light' ? 'Тёмная тема' : 'Светлая тема')} icon="◐"
                    onClick={() => void savePatch({ theme: settings.theme === 'light' ? 'dark' : 'light' })} />
                  <Tile id="settings-tutorial" label={t('Обучение')} onClick={() => setScreen('tutorial')} />
                </div>
              </div>
            </div>}
            {settingsPage === 'tracking' && <div className="aac-settings-grid aac-settings-grid--tracking">
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Стабилизация взгляда')}</span>
                <strong>{t(settings.trackingPreset === 'stable' ? 'Стабильно' : settings.trackingPreset === 'fast' ? 'Быстро' : 'Сбалансировано')}</strong>
                <span className="aac-setting__hint">{t('Стабильно — меньше дрожания; быстро — быстрее отклик.')}</span>
                <div className="aac-setting__actions">
                  <Tile id="preset-stable" label={t('Стабильно')} onClick={() => void savePatch({ trackingPreset: 'stable', trackingAlgorithm: 'adaptive' })} />
                  <Tile id="preset-balanced" label={t('Сбалансировано')} onClick={() => void savePatch({ trackingPreset: 'balanced', trackingAlgorithm: 'adaptive' })} />
                  <Tile id="preset-fast" label={t('Быстро')} onClick={() => void savePatch({ trackingPreset: 'fast', trackingAlgorithm: 'adaptive' })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Указатель взгляда')}</span>
                <strong>{t(settings.showGazeCursor ? 'Показан' : 'Скрыт')}</strong>
                <span className="aac-setting__hint">{t('Показывает положение взгляда на экране.')}</span>
                <div className="aac-setting__actions">
                  <Tile id="cursor-toggle" label={t(settings.showGazeCursor ? 'Скрыть указатель' : 'Показать указатель')}
                    onClick={() => void savePatch({ showGazeCursor: !settings.showGazeCursor })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Алгоритм взгляда')}</span>
                <strong>{t(settings.trackingAlgorithm === 'adaptive' ? 'Адаптивный' : 'Стандартный')}</strong>
                <div className="aac-setting__actions">
                  <Tile id="tracking-standard" label={t('Стандартный')} onClick={() => void savePatch({ trackingAlgorithm: 'standard' })} />
                  <Tile id="tracking-adaptive" label={t('Адаптивный')} onClick={() => void savePatch({ trackingAlgorithm: 'adaptive' })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Чувствительность адаптивного режима')}</span>
                <strong>{Math.round(settings.sensitivity * 100)}%</strong>
                <div className="aac-setting__actions">
                  <Tile id="sensitivity-less" label="−" disabled={settings.trackingAlgorithm !== 'adaptive' || settings.sensitivity <= 0.5}
                    onClick={() => void savePatch({ sensitivity: Math.max(0.5, +(settings.sensitivity - 0.1).toFixed(1)) })} />
                  <Tile id="sensitivity-more" label="+" disabled={settings.trackingAlgorithm !== 'adaptive' || settings.sensitivity >= 1.5}
                    onClick={() => void savePatch({ sensitivity: Math.min(1.5, +(settings.sensitivity + 0.1).toFixed(1)) })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Время удержания')}</span>
                <strong>{t('{0} с', dwellMs / 1000)}</strong>
                <div className="aac-setting__actions">
                  <Tile id="dwell-less" label="−" disabled={dwellMs <= 500} onClick={() => void savePatch({ dwellOverrideMs: Math.max(500, dwellMs - 200) })} />
                  <Tile id="dwell-more" label="+" disabled={dwellMs >= 5000} onClick={() => void savePatch({ dwellOverrideMs: Math.min(5000, dwellMs + 200) })} />
                  <Tile id="dwell-reset" label={t('По режиму')} disabled={settings.dwellOverrideMs === null} onClick={() => void savePatch({ dwellOverrideMs: null })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Точность и состояние')}</span>
                <div className="aac-setting__actions">
                  <Tile id="recalibrate" label={t('Калибровка')} icon="⊕" onClick={() => setScreen('calibration')} />
                  <Tile id="diagnostics" label={t('Диагностика')} icon="▤" onClick={onDiagnostics} />
                </div>
              </div>
            </div>}
            {settingsPage === 'language' && <div className="aac-grid aac-grid--modes">
              {([['RU', 'Русский'], ['KZ', 'Қазақша'], ['EN', 'English']] as const).map(([id, name]) =>
                <Tile key={id} id={`lang-${id}`} label={`${id} · ${name}`} tone={language === id ? 'teal' : 'default'}
                  onClick={() => void savePatch({ language: id })} />)}
            </div>}
            {settingsPage === 'speech' && <div className="aac-settings-grid">
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Системный голос')}</span>
                <strong className="aac-setting__value" aria-live="polite">{selectedVoice?.name ?? t('Нет локального голоса для этого языка')}</strong>
                <div className="aac-setting__actions">
                  <Tile id="voice-next" label={t('Другой голос')} icon="❞" onClick={nextVoice} disabled={savingSpeech || voices.length < 2} />
                  <Tile id="voice-preview" label={t('Проверить')} icon="▶" disabled={savingSpeech}
                    onClick={() => speak('Здравствуйте. Проверка озвучивания.', false)} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Скорость речи')}</span>
                <strong aria-live="polite">{settings.speech.rate.toFixed(1)}×</strong>
                <div className="aac-setting__actions">
                  <Tile id="speech-slower" label={t('Медленнее')} disabled={savingSpeech || settings.speech.rate <= 0.5}
                    onClick={() => void saveSpeech({ rate: Math.max(0.5, +(settings.speech.rate - 0.1).toFixed(1)) })} />
                  <Tile id="speech-faster" label={t('Быстрее')} disabled={savingSpeech || settings.speech.rate >= 2}
                    onClick={() => void saveSpeech({ rate: Math.min(2, +(settings.speech.rate + 0.1).toFixed(1)) })} />
                </div>
              </div>
              <div className="aac-setting">
                <span className="aac-setting__label">{t('Громкость')}</span>
                <strong aria-live="polite">{Math.round(settings.speech.volume * 100)}%</strong>
                <div className="aac-setting__actions">
                  <Tile id="volume-down" label={t('Тише')} disabled={savingSpeech || settings.speech.volume <= 0}
                    onClick={() => void saveSpeech({ volume: Math.max(0, +(settings.speech.volume - 0.1).toFixed(1)) })} />
                  <Tile id="volume-up" label={t('Громче')} disabled={savingSpeech || settings.speech.volume >= 1}
                    onClick={() => void saveSpeech({ volume: Math.min(1, +(settings.speech.volume + 0.1).toFixed(1)) })} />
                </div>
              </div>
            </div>}
            {settingsPage === 'telegram' && <div className="aac-forms-grid">
              <div className="aac-form-card">
                <h2>{t('Получатель')}</h2>
                <label>{t('Имя')}<input value={recipientDraft} onChange={(event) => setRecipientDraft(event.target.value)} maxLength={80} /></label>
                <label>Chat ID<input value={chatIdDraft} onChange={(event) => setChatIdDraft(event.target.value)} maxLength={32} /></label>
                <label>Bot Token<input value={tokenDraft} onChange={(event) => setTokenDraft(event.target.value)} type="password"
                  autoComplete="off" placeholder={t(settings.telegram.configured ? 'Сохранён защищённо' : 'Вставьте токен')} /></label>
                {settings.telegram.configured && <button type="button" data-gaze-id="telegram-clear-token"
                  className="aac-clear-token" onClick={() => void clearTelegramToken()}>{t('Удалить токен')}</button>}
              </div>
              <div className="aac-form-card">
                <h2>{t('Сообщение')}</h2>
                <label>{t('Текст уведомления')}<textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} maxLength={500} /></label>
                <div className="aac-form-actions">
                  <Tile id="telegram-save" label={t('Сохранить')} icon="✓" tone="teal" onClick={() => void saveTelegram()} />
                  <Tile id="telegram-test" label={t('Проверить связь')} icon="↗" onClick={() => void sendTest()} disabled={busy || !settings.telegram.configured} />
                </div>
              </div>
            </div>}
            {settingsPage === 'phrases' && <div className="aac-forms-grid">
              <form className="aac-form-card" onSubmit={(event) => { event.preventDefault(); void saveCustomPhrase(); }}>
                <div className="aac-form-actions">
                  <Tile id="clear-history" label={t(confirmClear ? 'Отмена' : 'Очистить историю подсказок')}
                    disabled={settings.phraseHistory.length === 0} onClick={() => setConfirmClear(!confirmClear)} />
                  {confirmClear && <Tile id="confirm-clear-history" label={t('Подтвердить')} onClick={() => {
                    setConfirmClear(false);
                    void window.gaze.clearPhraseHistory().then((history) => {
                      onHistoryChange(history);
                      setNotificationStatus('История очищена.');
                    }, () => setNotificationStatus('Не удалось очистить историю.'));
                  }} />}
                </div>
                <h2>{t(editingPhrase === null ? 'Новая фраза' : 'Редактирование')}</h2>
                <label>{t('Текст фразы')}<input value={phraseDraft} disabled={savingPhrases}
                  onChange={(event) => setPhraseDraft(event.target.value)} maxLength={100} placeholder={t('Введите фразу')} /></label>
                <div className="aac-form-actions">
                  <Tile id="custom-save" label={t('Сохранить')} icon="✓" tone="teal" type="submit" disabled={savingPhrases} />
                  {editingPhrase !== null && <Tile id="custom-cancel" label={t('Отмена')} disabled={savingPhrases} onClick={clearPhraseEditor} />}
                </div>
              </form>
              <div className="aac-form-card aac-custom-list">
                <h2>{t('Сохранённые фразы')}</h2>
                {settings.customPhrases.length === 0 && <p>{t('Добавленные фразы появятся в категории «Общение».')}</p>}
                {settings.customPhrases.slice(firstCustom, firstCustom + CUSTOM_PHRASES_PER_PAGE).map((phrase, index) => {
                  const phraseIndex = firstCustom + index;
                  const confirming = pendingDeletion === phrase;
                  return <div className="aac-custom-row" key={phrase}>
                    <span title={phrase}>{confirming ? t('Удалить «{0}»?', phrase) : phrase}</span>
                    <button type="button" disabled={savingPhrases}
                      data-gaze-id={confirming ? `custom-confirm-delete-${phraseIndex}` : `custom-edit-${phraseIndex}`}
                      onClick={() => {
                        if (confirming) void deleteCustomPhrase(phrase);
                        else { setEditingPhrase(phrase); setPhraseDraft(phrase); setPendingDeletion(null); }
                      }}>{t(confirming ? 'Подтвердить' : 'Изменить')}</button>
                    <button type="button" disabled={savingPhrases}
                      data-gaze-id={confirming ? `custom-keep-${phraseIndex}` : `custom-delete-${phraseIndex}`}
                      onClick={() => setPendingDeletion(confirming ? null : phrase)}>{t(confirming ? 'Отмена' : 'Удалить')}</button>
                  </div>;
                })}
                {customPages > 1 && <div className="aac-form-actions">
                  <Tile id="custom-prev" label={t('← Назад')} disabled={savingPhrases || customPage === 0}
                    onClick={() => { setPendingDeletion(null); setCustomPage(customPage - 1); }} />
                  <Tile id="custom-next" label={t('Далее →')} disabled={savingPhrases || customPage >= customPages - 1}
                    onClick={() => { setPendingDeletion(null); setCustomPage(customPage + 1); }} />
                </div>}
              </div>
            </div>}
          </div>
        </>}
      </div>

      {!standalone && shownScreen !== 'help' && shownScreen !== 'exit' && shownScreen !== 'mode' && <div className={`aac-last ${screen === 'settings' ? 'aac-last--settings' : ''}`} aria-live="polite">
        <span className="aac-last__icon" aria-hidden="true">❞</span>
        <div>
          <span className="aac-last__caption">{t('Последняя фраза')}</span>
          <strong>{lastPhrase ? (lastPhraseId.startsWith('custom:') ? lastPhrase : t(lastPhrase)) : t('Выберите фразу на экране')}</strong>
        </div>
        <Tile id="repeat-last" label={t('Повторить')} icon="↻" disabled={!lastPhrase}
          onClick={() => speak(lastPhrase, false, lastPhraseId.startsWith('custom:'))} />
      </div>}
      {standalone && shownScreen !== 'tutorial' && <nav className="aac-nav aac-tool-nav" aria-label={t('Основные действия')}>
        {shownScreen === 'calibration' ? <Tile id="tool-back" label={t('Назад')} onClick={() => setScreen('settings')} /> :
          shownScreen === 'profiles' ? <Tile id="tool-back" label={t('Назад')} onClick={backToTools} /> : null}
        {shownScreen === 'tools' && <Tile id="tool-home" label={t('Главная')} onClick={navigateHome} />}
        {workspace && toast}
        <Tile id="tool-pause" label={t('Пауза')} icon="Ⅱ" onClick={() => onPauseChange(true)} />
      </nav>}
      {!standalone && shownScreen !== 'help' && shownScreen !== 'exit' && shownScreen !== 'mode' && <nav className="aac-nav" aria-label={t('Основные действия')}>
        {screen !== 'home' && <Tile id="nav-back" label={t('Назад')} icon="←" onClick={navigateBack} />}
        <Tile id="nav-home" label={t('Главная')} icon="⌂" onClick={navigateHome} />
        <Tile id="nav-tools" label={t('Инструменты')} icon="⊞" onClick={backToTools} />
        <Tile id="nav-categories" label={t('Все фразы')} icon="▦" onClick={() => setScreen('categories')} />
        <Tile id="nav-settings" label={t('Настройки')} icon="⚙" onClick={() => setScreen('settings')} />
        <Tile id="nav-pause" label={t('Пауза')} icon="Ⅱ" onClick={() => onPauseChange(true)} />
        <Tile id="nav-exit" label={t('Выход')} icon="⏻" onClick={() => setScreen('exit')} />
      </nav>}
      {!workspace && toast}
    </main>
    </div>
  </>;
}
