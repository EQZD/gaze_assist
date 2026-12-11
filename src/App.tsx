import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AppSettings, CalibrationPattern, ProfileList, ProfileUpdate, SettingsPatch, TrackingAlgorithm } from '../electron/contracts';
import type { AnalyticsFrame } from '../electron/analyticsData';
import { DEFAULT_SETTINGS } from '../electron/validation';
import { gazeModes, recommendGazeMode, type GazeMode } from '../electron/gazeModes';
import {
  CALIBRATION_VERSION, CalibrationSession, calibrationNeedsRepeat, calibrationPoseChanged, extractGazeSample, predictGaze,
  type CalibrationState, type ScreenPoint,
} from './gaze';
import { GAZE_CALIBRATION_CONFIDENCE, GAZE_MIN_CONFIDENCE } from './gaze/types';
import { DiagnosticOverlay } from './tracking/DiagnosticOverlay';
import { useFaceTracking } from './tracking/useFaceTracking';
import { useGazeControl } from './useGazeControl';
import Board from './ui/Board';
import { locales, translate, translateFeedback } from './ui/locale';
import './station.css';

type Screen = 'splash' | 'camera' | 'calibration' | 'diagnostics' | 'board' | 'error';
const CALIBRATION_RETRY_SECONDS = 8;

export default function App() {
  const camera = useFaceTracking();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [profileList, setProfileList] = useState<ProfileList>({ activeId: 'default', profiles: [] });
  const [screen, setScreen] = useState<Screen>('splash');
  const [paused, setPaused] = useState(false);
  const [suggestedMode, setSuggestedMode] = useState<GazeMode | null>(null);
  const [bootError, setBootError] = useState('');
  const [calibration, setCalibration] = useState<CalibrationState | null>(null);
  const [viewport, setViewport] = useState({ width: innerWidth, height: innerHeight });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [autoCalibration, setAutoCalibration] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState(CALIBRATION_RETRY_SECONDS);
  const [calibrationPattern, setCalibrationPattern] = useState<CalibrationPattern>('five');
  const [testAlgorithm, setTestAlgorithm] = useState<TrackingAlgorithm | null>(null);
  const session = useRef<CalibrationSession | null>(null);
  const { frame, startCamera, activeCameraId, cameraStatus, trackingStatus } = camera;

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const { settings: stored, ...profiles } = await window.gaze.getProfiles();
        if (!mounted) return;
        setProfileList(profiles);
        setSettings(stored);
        const calibrated = stored.calibration?.version === CALIBRATION_VERSION;
        setAutoCalibration(!calibrated);
        setScreen(calibrated ? 'board' : 'camera');
      } catch {
        if (!mounted) return;
        setSettings(structuredClone(DEFAULT_SETTINGS));
        setBootError('Локальные настройки недоступны. Можно продолжить общение с временными настройками.');
        setScreen('error');
      }
    };
    void load();
    const resize = () => setViewport({ width: innerWidth, height: innerHeight });
    window.addEventListener('resize', resize);
    return () => { mounted = false; window.removeEventListener('resize', resize); };
  }, []);

  const chosenCamera = settings?.cameraId;
  useEffect(() => {
    if (chosenCamera !== undefined) void startCamera(chosenCamera || undefined);
  }, [chosenCamera, startCamera]);

  const cameraKey = activeCameraId ?? '';
  const storedProfile = settings?.calibration;
  const profile = storedProfile?.version === CALIBRATION_VERSION ? storedProfile : null;
  const differentSetup = !!profile && cameraStatus === 'active' &&
    calibrationNeedsRepeat(profile, cameraKey, viewport.width, viewport.height);
  const [staleFrame, setStaleFrame] = useState(false);
  useEffect(() => {
    setStaleFrame(false);
    if (!frame) return;
    const timer = window.setTimeout(() => setStaleFrame(true), Math.max(0, frame.timestamp + 350 - performance.now()));
    return () => clearTimeout(timer);
  }, [frame]);
  const sample = useMemo(() => !staleFrame && cameraStatus === 'active' && trackingStatus === 'ready' &&
    frame?.faceCount === 1 && frame.brightness >= 0.10
    ? extractGazeSample(frame.landmarks[0], frame.timestamp, frame.brightness, frame.imageAspectRatio) : null,
  [frame, staleFrame, cameraStatus, trackingStatus]);
  const poseChanged = !!(profile && sample && !sample.blink && sample.confidence >= GAZE_MIN_CONFIDENCE && calibrationPoseChanged(profile, sample));
  const measuring = screen === 'calibration' && calibration?.phase !== 'failed';
  const usableProfile = (!differentSetup && !poseChanged && !measuring) ? profile : null;
  const dwellMs = settings?.dwellOverrideMs ?? gazeModes[settings?.gazeMode ?? 'low'].dwellMs;
  const { point, cursorPoint, stability, observedAt, disarmSelection } = useGazeControl(sample, usableProfile, dwellMs, paused && screen === 'board', {
    algorithm: testAlgorithm ?? settings?.trackingAlgorithm ?? 'adaptive', sensitivity: settings?.sensitivity ?? 1,
    preset: settings?.trackingPreset ?? 'stable',
  }, cameraStatus === 'active' && (frame?.faceCount ?? 0) < 2);
  const goodFrame = !!sample && !sample.blink && sample.confidence >= GAZE_CALIBRATION_CONFIDENCE;
  const validPoint = point?.timestampMs === frame?.timestamp && point && point.confidence >= GAZE_MIN_CONFIDENCE ? point : null;
  const frameReading: AnalyticsFrame | null = !frame || staleFrame ? null :
    observedAt === frame.timestamp || !sample ? { timestampMs: frame.timestamp, fps: frame.fps,
      valid: !!validPoint, stability: validPoint ? stability : null,
      ...(validPoint ? { position: { x: validPoint.x, y: validPoint.y } } : {}) } : null;

  let status = 'Камера выключена';
  if (cameraStatus === 'requesting') status = 'Подключение камеры';
  if (cameraStatus === 'error') status = 'Камера недоступна';
  if (cameraStatus === 'active') {
    if (trackingStatus === 'error') status = 'Ошибка распознавания';
    else if (trackingStatus === 'loading') status = 'Загрузка модели';
    else if (!frame || staleFrame) status = 'Ожидание кадра';
    else if (frame.brightness < 0.10) status = 'Недостаточно света';
    else if (frame.faceCount > 1) status = 'В кадре несколько лиц';
    else if (frame.faceCount === 0) status = 'Лицо не найдено';
    else if (sample?.blink) status = 'Моргание';
    else if (!goodFrame) status = 'Глаза плохо видны';
    else if (differentSetup) status = 'Требуется повторная калибровка';
    else if (poseChanged) status = 'Изменилось положение головы';
    else if (!profile && screen === 'board') status = 'Требуется калибровка';
    else status = 'Лицо и глаза видны';
  }
  const beginCalibration = useCallback((pattern: CalibrationPattern = 'five') => {
    if (cameraStatus !== 'active' || trackingStatus !== 'ready') { setScreen('camera'); return; }
    setAutoCalibration(false);
    setCalibrationPattern(pattern);
    session.current = new CalibrationSession(cameraKey, viewport.width, viewport.height, { pattern, previous: profile ?? undefined });
    setCalibration(session.current.getState());
    setSaveError('');
    setScreen('calibration');
  }, [cameraKey, cameraStatus, trackingStatus, viewport, profile]);

  useEffect(() => {
    if (screen !== 'camera' || !autoCalibration || !goodFrame) return;
    const timer = window.setTimeout(() => beginCalibration(), 2500);
    return () => clearTimeout(timer);
  }, [screen, autoCalibration, goodFrame, beginCalibration]);

  useEffect(() => {
    if (screen !== 'board') setTestAlgorithm(null);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'calibration' || calibration?.phase !== 'failed') return;
    setRetrySeconds(CALIBRATION_RETRY_SECONDS);
    const deadline = performance.now() + CALIBRATION_RETRY_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.ceil((deadline - performance.now()) / 1000);
      if (remaining > 0) setRetrySeconds(remaining);
      else {
        window.clearInterval(timer);
        setAutoCalibration(true);
        setScreen('camera');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen, calibration?.phase]);

  // A profile fitted across different camera/window geometries is unusable.
  useEffect(() => {
    if (!session.current) return;
    session.current = null;
    setCalibration(null);
    setAutoCalibration(true);
    setScreen('camera');
  }, [cameraKey, viewport.width, viewport.height]);

  const saveProfile = useCallback(async (profileToSave: NonNullable<AppSettings['calibration']>, lastFixation: ScreenPoint | null) => {
    setSaving(true);
    try {
      const updated = await window.gaze.saveCalibration(profileToSave);
      disarmSelection(lastFixation);
      setSettings(updated);
      const suitable = recommendGazeMode(profileToSave.validationError);
      setSuggestedMode(gazeModes[suitable].buttons < gazeModes[updated.gazeMode].buttons ? suitable : updated.gazeMode);
      setSaveError('');
      setScreen('board');
    } catch {
      setSaveError('Не удалось сохранить калибровку на диске.');
    } finally { setSaving(false); }
  }, [disarmSelection]);

  useEffect(() => {
    const measuring = session.current;
    if (screen !== 'calibration' || !measuring) return;
    const next = measuring.add(document.hasFocus() ? sample : null, performance.now());
    setCalibration(next);
    if (next.phase === 'complete' && next.profile) {
      session.current = null;
      void saveProfile(next.profile, sample ? predictGaze(sample, next.profile) : null);
    }
    if (next.phase === 'failed') session.current = null;
  }, [sample, screen, saveProfile]);

  const openBoard = () => {
    setAutoCalibration(false);
    session.current = null;
    setScreen('board');
  };
  const saveSettings = async (patch: SettingsPatch) => {
    setSettings(await window.gaze.saveSettings(patch));
  };
  const updateProfile = ({ settings: stored, ...next }: ProfileUpdate) => {
    if (next.activeId !== profileList.activeId) {
      disarmSelection();
      setSuggestedMode(null);
      setPaused(false);
      setTestAlgorithm(null);
    }
    setSettings(stored);
    setProfileList(next);
  };
  const language = settings?.language ?? 'RU';
  const t = (text: string, ...values: (string | number)[]) => translate(language, text, ...values);
  useEffect(() => { document.documentElement.lang = locales[language]; }, [language]);
  const theme = settings?.theme ?? 'light';
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const preview = screen === 'camera' || screen === 'diagnostics';
  const diagnostics = screen === 'diagnostics';
  const screenButton = (id: string, label: string, action: () => void, disabled = false, primary = false) =>
    <button type="button" data-gaze-id={id} disabled={disabled} className={primary ? 'station-button primary' : 'station-button'} onClick={action}>{t(label)}</button>;

  return <>
    {settings && <div hidden={screen !== 'board'}>
      <Board key={profileList.activeId} settings={settings} onSaveSettings={saveSettings} onSettingsUpdated={setSettings}
        profileList={profileList} onProfileUpdate={updateProfile}
        onHistoryChange={(phraseHistory) => setSettings((saved) => saved && { ...saved, phraseHistory })}
        onLearningUpdated={(patch) => setSettings((saved) => saved && { ...saved, ...patch })}
        suggestedMode={suggestedMode} onModeConfirmed={() => setSuggestedMode(null)}
        onRecalibrate={beginCalibration} onDiagnostics={() => setScreen('diagnostics')} onCameraCheck={() => setScreen('camera')}
        canQuickCalibrate={!!profile && !differentSetup && cameraStatus === 'active'}
        trackingReady={screen === 'board' && !!usableProfile && (!!cursorPoint || goodFrame) && !paused} cameraLabel={t(status)}
        testTrackingReady={screen === 'board' && !!usableProfile && !!frame && !staleFrame && !paused && cameraStatus === 'active' && trackingStatus === 'ready'}
        dwellMs={dwellMs} frameReading={frameReading} onSetTestAlgorithm={setTestAlgorithm}
        cameras={camera.cameras} gazePaused={paused} onPauseChange={setPaused} />
    </div>}
    <section className={`station${diagnostics ? '' : ' station--check'}${preview ? '' : ' station-offstage'}`} aria-hidden={!preview} inert={!preview}>
      <header className="station-bar"><span className="station-brand"><i aria-hidden="true">◉</i> Gaze Assistant</span><span>{t('Настройка взгляда')}</span></header>
      <main className="station-content">
        <div className="station-copy">
          <p className="station-kicker">{t('Управление взглядом')}</p>
          <h1>{t(diagnostics ? 'Диагностика' : 'Проверка камеры')}</h1>
          <p className="station-lead">{t(diagnostics ? 'Показатели текущего видеопотока обновляются на этом устройстве.' : 'Сядьте прямо, примерно в 50–70 см от экрана. Осветите лицо спереди и расположите камеру на уровне глаз.')}</p>
          <div className={'station-status' + (goodFrame ? ' ok' : '')} role="status"><i />{t(status)}</div>
          {autoCalibration && !diagnostics && <p className="station-note">{t('Когда лицо будет хорошо видно, калибровка начнётся автоматически.')}</p>}
          {(camera.error || differentSetup || poseChanged) && <p className="station-note">{translateFeedback(language, camera.error ?? 'Для точного выбора пройдите калибровку в текущем положении.')}</p>}
          {diagnostics && <dl className="readings">
            <div><dt>{t('Частота')}</dt><dd>{frame && !staleFrame ? frame.fps.toFixed(1) : '—'} FPS</dd></div>
            <div><dt>{t('Лиц в кадре')}</dt><dd>{frame && !staleFrame ? frame.faceCount : '—'}</dd></div>
            <div><dt>{t('Яркость')}</dt><dd>{frame && !staleFrame ? Math.round(frame.brightness * 100) + '%' : '—'}</dd></div>
            <div><dt>{t('Достоверность')}</dt><dd>{sample ? Math.round(sample.confidence * 100) + '%' : '—'}</dd></div>
            <div><dt>{t('Стабильность взгляда')}</dt><dd>{stability === null ? '—' : Math.round(stability * 100) + '%'}</dd></div>
            <div><dt>{t('Управление взглядом')}</dt><dd>{t(!usableProfile && goodFrame && !poseChanged && !differentSetup
              ? 'Требуется калибровка' : !goodFrame || poseChanged || differentSetup ? status
                : !validPoint ? 'Ожидание свежего кадра взгляда' : 'Взгляд активен')}</dd></div>
            <div><dt>{t('Поворот головы X / Y')}</dt><dd>{sample ? sample.headX.toFixed(2) + ' / ' + sample.headY.toFixed(2) : '—'}</dd></div>
            <div><dt>{t('Модель')}</dt><dd>{t(trackingStatus === 'ready' ? 'Готова' : trackingStatus === 'error' ? 'Ошибка' : 'Загрузка')}</dd></div>
          </dl>}
        </div>
        <div className={`station-preview${diagnostics ? '' : ' station-preview--offstage'}`} aria-hidden={!diagnostics}>
          <video ref={camera.videoRef} autoPlay muted playsInline aria-label={t('Зеркальное изображение с камеры')} />
          {diagnostics && <DiagnosticOverlay frame={staleFrame ? null : frame} videoRef={camera.videoRef} />}
          {cameraStatus !== 'active' && <div className="camera-placeholder"><span aria-hidden="true">◉</span><strong>{t('Нет изображения')}</strong></div>}
          {diagnostics && <span className="preview-caption">{t('Предпросмотр камеры')}</span>}
        </div>
        <div className="station-actions">
          {screenButton('station-calibrate', 'Калибровка · 5 точек', () => beginCalibration(), cameraStatus !== 'active' || trackingStatus !== 'ready', true)}
          {screenButton('station-calibrate-nine', 'Точная калибровка · 9 точек', () => beginCalibration('nine'), cameraStatus !== 'active' || trackingStatus !== 'ready')}
          {profile && !differentSetup && screenButton('station-calibrate-quick', 'Быстрая калибровка', () => beginCalibration('quick'), cameraStatus !== 'active' || trackingStatus !== 'ready')}
          {screenButton('station-board', 'К общению', openBoard)}
          {screenButton('station-camera-retry', 'Подключить заново', () => void camera.retry(), cameraStatus === 'requesting')}
          {cameraStatus === 'active' && screenButton('station-camera-stop', 'Остановить камеру', camera.stopCamera)}
          {screenButton('station-diagnostics', diagnostics ? 'К проверке камеры' : 'Диагностика', () => setScreen(diagnostics ? 'camera' : 'diagnostics'))}
        </div>
      </main>
    </section>
    {screen === 'splash' && <main className="center-screen"><h1>Gaze Assistant</h1><p role="status">{t('Загрузка настроек…')}</p></main>}
    {screen === 'error' && <main className="center-screen"><h1>{t('Ошибка запуска')}</h1><p role="alert">{t(bootError)}</p>{screenButton('error-board', 'К общению', openBoard)}</main>}
    {screen === 'calibration' && calibration && <main className="calibration-screen">
      <div className="calibration-info"><span className="station-kicker">{t('Настройка взгляда')}</span>
        <h1>{t(calibration.phase === 'validating' ? 'Проверка точности' : 'Калибровка')}</h1>
        <p aria-live="polite">{translateFeedback(language, saveError || (!goodFrame && calibration.target ? status : calibration.message))}</p>
        {calibration.target && <p className="calibration-tip">{t('Смотрите в центр точки. Старайтесь двигать глазами, сохраняя положение головы.')}</p>}
        {calibration.target && <small>{t('Точка {0} из {1}', calibration.targetIndex + 1, calibration.targetCount)}</small>}
        {calibration.phase === 'failed' && <small>{t('Автоповтор через {0} с', retrySeconds)}</small>}
      </div>
      {calibration.target && <div className="calibration-dot" aria-label={t('Точка фиксации')} style={{
        left: calibration.target.x * 100 + '%', top: calibration.target.y * 100 + '%', '--progress': calibration.progress,
      } as CSSProperties}><i /></div>}
      <div className="calibration-actions">
        {saveError && calibration.profile && screenButton('cal-save', 'Повторить сохранение', () => void saveProfile(calibration.profile!, null), saving, true)}
        {calibration.phase === 'failed' && screenButton('cal-retry', 'Начать заново', () => beginCalibration(calibrationPattern === 'quick' ? 'five' : calibrationPattern), false, true)}
        {screenButton('cal-cancel', 'К общению', openBoard, saving)}
      </div>
    </main>}
    {settings?.showGazeCursor && profile && !differentSetup && !measuring && cameraStatus === 'active' && cursorPoint && <div className="gaze-cursor" aria-hidden="true"
      style={{ left: `clamp(14px, ${cursorPoint.x * 100}%, calc(100% - 14px))`, top: `clamp(14px, ${cursorPoint.y * 100}%, calc(100% - 14px))` }} />}
  </>;
}
