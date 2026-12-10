import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AppSettings } from '../electron/contracts';
import { DEFAULT_SETTINGS } from '../electron/validation';
import {
  CALIBRATION_VERSION, CalibrationSession, calibrationNeedsRepeat, calibrationPoseChanged, extractGazeSample, predictGaze,
  type CalibrationState, type ScreenPoint,
} from './gaze';
import { DiagnosticOverlay } from './tracking/DiagnosticOverlay';
import { useFaceTracking } from './tracking/useFaceTracking';
import { useGazeControl } from './useGazeControl';
import Board from './ui/Board';
import './station.css';

type Screen = 'splash' | 'camera' | 'calibration' | 'diagnostics' | 'board' | 'error';
const CALIBRATION_RETRY_SECONDS = 8;

export default function App() {
  const camera = useFaceTracking();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [screen, setScreen] = useState<Screen>('splash');
  const [paused, setPaused] = useState(false);
  const [bootError, setBootError] = useState('');
  const [calibration, setCalibration] = useState<CalibrationState | null>(null);
  const [viewport, setViewport] = useState({ width: innerWidth, height: innerHeight });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [autoCalibration, setAutoCalibration] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState(CALIBRATION_RETRY_SECONDS);
  const session = useRef<CalibrationSession | null>(null);
  const { frame, startCamera, activeCameraId, cameraStatus, trackingStatus } = camera;

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const stored = await window.gaze.getSettings();
        if (!mounted) return;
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
  const poseChanged = !!(profile && sample && calibrationPoseChanged(profile, sample));
  const usableProfile = (!differentSetup && !poseChanged && screen !== 'calibration') ? profile : null;
  const { point, disarmSelection } = useGazeControl(sample, usableProfile, settings?.dwellMs ?? 1500, paused && screen === 'board');
  const goodFrame = !!sample && !sample.blink && sample.confidence >= 0.58;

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
    else status = 'Лицо и глаза видны';
  }
  const beginCalibration = useCallback(() => {
    if (cameraStatus !== 'active') { setScreen('camera'); return; }
    setAutoCalibration(false);
    session.current = new CalibrationSession(cameraKey, viewport.width, viewport.height);
    setCalibration(session.current.getState());
    setSaveError('');
    setScreen('calibration');
  }, [cameraKey, cameraStatus, viewport]);

  useEffect(() => {
    if (screen !== 'camera' || !autoCalibration || !goodFrame) return;
    const timer = window.setTimeout(beginCalibration, 2500);
    return () => clearTimeout(timer);
  }, [screen, autoCalibration, goodFrame, beginCalibration]);

  // Give the user time to return to their usual position before starting a new measurement.
  useEffect(() => {
    if (screen !== 'board' || (!differentSetup && !poseChanged)) return;
    const timer = window.setTimeout(() => { setAutoCalibration(true); setScreen('camera'); }, 2600);
    return () => clearTimeout(timer);
  }, [differentSetup, poseChanged, screen]);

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
      setSaveError('');
      setScreen('board');
    } catch {
      setSaveError('Не удалось сохранить калибровку на диске.');
    } finally { setSaving(false); }
  }, [disarmSelection]);

  useEffect(() => {
    const measuring = session.current;
    if (screen !== 'calibration' || !measuring) return;
    const next = measuring.add(sample, performance.now());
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
  const saveSettings = async (patch: Partial<AppSettings>) => {
    setSettings(await window.gaze.saveSettings(patch));
  };
  const preview = screen === 'camera' || screen === 'diagnostics';
  const diagnostics = screen === 'diagnostics';
  const screenButton = (id: string, label: string, action: () => void, disabled = false, primary = false) =>
    <button type="button" data-gaze-id={id} disabled={disabled} className={primary ? 'station-button primary' : 'station-button'} onClick={action}>{label}</button>;

  return <>
    {settings && <div hidden={screen !== 'board'}>
      <Board settings={settings} onSaveSettings={saveSettings} onSettingsUpdated={setSettings}
        onRecalibrate={beginCalibration} onDiagnostics={() => setScreen('diagnostics')} onCameraCheck={() => setScreen('camera')}
        trackingReady={!!point && !paused} cameraLabel={status} cameras={camera.cameras} gazePaused={paused} onPauseChange={setPaused} />
    </div>}
    <section className={preview ? 'station' : 'station station-offstage'} aria-hidden={!preview} inert={!preview}>
      <header className="station-bar"><span className="station-brand"><i aria-hidden="true">◉</i> Gaze Assistant</span><span>Настройка взгляда</span></header>
      <main className="station-content">
        <div className="station-copy">
          <p className="station-kicker">Управление взглядом</p>
          <h1>{diagnostics ? 'Диагностика' : 'Проверка камеры'}</h1>
          <p className="station-lead">{diagnostics ? 'Показатели текущего видеопотока обновляются на этом устройстве.' : 'Расположитесь напротив камеры. Лицо и оба глаза должны быть видны в окне справа.'}</p>
          <div className={'station-status' + (goodFrame ? ' ok' : '')} role="status"><i />{status}</div>
          {autoCalibration && !diagnostics && <p className="station-note">Когда лицо будет хорошо видно, калибровка начнётся автоматически.</p>}
          {(camera.error || differentSetup || poseChanged) && <p className="station-note">{camera.error ?? 'Для точного выбора пройдите калибровку в текущем положении.'}</p>}
          {diagnostics && <dl className="readings">
            <div><dt>Частота</dt><dd>{frame && !staleFrame ? frame.fps.toFixed(1) : '—'} FPS</dd></div>
            <div><dt>Лиц в кадре</dt><dd>{frame && !staleFrame ? frame.faceCount : '—'}</dd></div>
            <div><dt>Яркость</dt><dd>{frame && !staleFrame ? Math.round(frame.brightness * 100) + '%' : '—'}</dd></div>
            <div><dt>Достоверность</dt><dd>{sample ? Math.round(sample.confidence * 100) + '%' : '—'}</dd></div>
            <div><dt>Поворот головы X / Y</dt><dd>{sample ? sample.headX.toFixed(2) + ' / ' + sample.headY.toFixed(2) : '—'}</dd></div>
            <div><dt>Модель</dt><dd>{trackingStatus === 'ready' ? 'Готова' : trackingStatus === 'error' ? 'Ошибка' : 'Загрузка'}</dd></div>
          </dl>}
        </div>
        <div className="station-preview">
          <video ref={camera.videoRef} autoPlay muted playsInline aria-label="Зеркальное изображение с камеры" />
          {preview && <DiagnosticOverlay frame={staleFrame ? null : frame} videoRef={camera.videoRef} />}
          {cameraStatus !== 'active' && <div className="camera-placeholder"><span aria-hidden="true">◉</span><strong>Нет изображения</strong></div>}
          {preview && <span className="preview-caption">Предпросмотр камеры</span>}
        </div>
        <div className="station-actions">
          {screenButton('station-calibrate', 'Калибровка', beginCalibration, cameraStatus !== 'active' || trackingStatus !== 'ready', true)}
          {screenButton('station-board', 'К общению', openBoard)}
          {screenButton('station-camera-retry', 'Подключить заново', () => void camera.retry(), cameraStatus === 'requesting')}
          {cameraStatus === 'active' && screenButton('station-camera-stop', 'Остановить камеру', camera.stopCamera)}
          {screenButton('station-diagnostics', diagnostics ? 'К проверке камеры' : 'Диагностика', () => setScreen(diagnostics ? 'camera' : 'diagnostics'))}
        </div>
      </main>
    </section>
    {screen === 'splash' && <main className="center-screen"><h1>Gaze Assistant</h1><p role="status">Загрузка настроек…</p></main>}
    {screen === 'error' && <main className="center-screen"><h1>Ошибка запуска</h1><p role="alert">{bootError}</p>{screenButton('error-board', 'К общению', openBoard)}</main>}
    {screen === 'calibration' && calibration && <main className="calibration-screen">
      <div className="calibration-info"><span className="station-kicker">Настройка взгляда</span>
        <h1>{calibration.phase === 'validating' ? 'Проверка точности' : 'Калибровка'}</h1>
        <p aria-live="polite">{saveError || (!goodFrame && calibration.target ? status : calibration.message)}</p>
        {calibration.target && <small>Точка {calibration.targetIndex + 1} из {calibration.phase === 'validating' ? 2 : 5}</small>}
        {calibration.phase === 'failed' && <small>Автоповтор через {retrySeconds} с</small>}
      </div>
      {calibration.target && <div className="calibration-dot" aria-label="Точка фиксации" style={{
        left: calibration.target.x * 100 + '%', top: calibration.target.y * 100 + '%', '--progress': calibration.progress,
      } as CSSProperties}><i /></div>}
      <div className="calibration-actions">
        {saveError && calibration.profile && screenButton('cal-save', 'Повторить сохранение', () => void saveProfile(calibration.profile!, null), saving, true)}
        {calibration.phase === 'failed' && screenButton('cal-retry', 'Начать заново', beginCalibration, false, true)}
        {screenButton('cal-cancel', 'К общению', openBoard, saving)}
      </div>
    </main>}
    {point && <div className="gaze-cursor" aria-hidden="true" style={{left: point.x * 100 + '%', top: point.y * 100 + '%'}} />}
  </>;
}
