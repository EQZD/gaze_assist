import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { Language } from '../../../electron/contracts';
import { GAZE_MAX_AGE_MS } from '../../gaze/types';
import {
  comparableRuns, summarizeAnalyticsRun, summarizeFixation,
  type AnalyticsAlgorithm, type AnalyticsAttempt, type AnalyticsConfiguration,
  type AnalyticsFrame, type AnalyticsReading, type AnalyticsRun,
} from '../../../electron/analyticsData';
import './analytics.css';

const TARGET_COUNT = 8;
const TARGET_TIMEOUT_MS = 10000;
const FIXATION_CONFIRM_MS = 200;
const JITTER_WINDOW_MS = 700;
const clock = () => Math.round(performance.timeOrigin + performance.now());

const copy: Record<Language, Record<string, string>> = {
  RU: {
    title: 'Аналитика взгляда', back: 'Назад', start: 'Начать сравнение', next: 'Запустить второй режим',
    standard: 'Прежний фильтр', adaptive: 'Стабилизированный', ready: 'Готово к тесту', unavailable: 'Сначала включите отслеживание взгляда.',
    instructions: 'Смотрите в центр подсвеченной кнопки и удерживайте взгляд до её выбора.',
    target: 'Цель', trial: 'Тест', of: 'из', stop: 'Остановить', export: 'Экспорт CSV',
    completed: 'Успешно', errors: 'Ошибки', misses: 'Пропуски', median: 'Медиана выбора', mean: 'Среднее время', calibration: 'Ошибка калибровки', methodTitle: 'Методика',
    fps: 'Средний FPS', validity: 'Корректные кадры', stability: 'Стабильность',
    jitter: 'Дрожание', targetError: 'Отклонение от центра', fixation: 'До фиксации', pixels: 'пкс', milliseconds: 'мс',
    noData: 'Нет данных', waiting: 'Ожидание взгляда', saved: 'Результат сохранён.',
    saveError: 'Не удалось сохранить результат.', exportError: 'Не удалось экспортировать CSV.',
    interrupted: 'Тест прерван: условия изменились. Начните сравнение заново.',
    comparable: 'Оба режима протестированы при одинаковых настройках, размере окна и последовательности целей.',
    notComparable: 'Результаты нельзя сравнить: условия тестов отличаются.',
    method: 'В каждой серии 8 целей, по 10 секунд на цель. Считаются активации взглядом. Выбор соседней кнопки считается ошибкой, истечение времени — пропуском. Время до фиксации измеряется от появления цели до 200 мс непрерывного взгляда в её пределах. Для выбранных целей дрожание и отклонение вычисляются за последние 700 мс по несмещённым к кнопкам координатам. Расстояния указаны в CSS-пикселях.',
  },
  KZ: {
    title: 'Көзқарас талдауы', back: 'Артқа', start: 'Салыстыруды бастау', next: 'Екінші режимді іске қосу',
    standard: 'Бұрынғы сүзгі', adaptive: 'Тұрақтандырылған', ready: 'Сынаққа дайын', unavailable: 'Алдымен көзқарасты бақылауды қосыңыз.',
    instructions: 'Ерекшеленген батырманың ортасына таңдалғанша қарап тұрыңыз.',
    target: 'Мақсат', trial: 'Сынақ', of: '/', stop: 'Тоқтату', export: 'CSV шығару',
    completed: 'Сәтті', errors: 'Қателер', misses: 'Өткізулер', median: 'Таңдау медианасы', mean: 'Орташа уақыт', calibration: 'Калибрлеу қатесі', methodTitle: 'Әдістеме',
    fps: 'Орташа FPS', validity: 'Жарамды кадрлар', stability: 'Тұрақтылық',
    jitter: 'Діріл', targetError: 'Ортадан ауытқу', fixation: 'Бекітуге дейін', pixels: 'пиксель', milliseconds: 'мс',
    noData: 'Дерек жоқ', waiting: 'Көзқарас күтілуде', saved: 'Нәтиже сақталды.',
    saveError: 'Нәтижені сақтау мүмкін болмады.', exportError: 'CSV шығару мүмкін болмады.',
    interrupted: 'Шарттар өзгерді. Салыстыруды қайта бастаңыз.',
    comparable: 'Екі режим бірдей баптау, терезе өлшемі және мақсаттар ретімен сыналды.',
    notComparable: 'Сынақ шарттары әртүрлі; нәтижелер салыстырылмайды.',
    method: 'Әр серияда 8 мақсат бар. Әр мақсатқа 10 секунд беріледі. Көзқараспен таңдау есептеледі. Басқа батырма — қате, уақыт бітуі — өткізу. Бекіту уақыты мақсат шыққаннан оған 200 мс бойы үздіксіз қарағанға дейін өлшенеді. Таңдалған мақсаттар үшін соңғы 700 мс бойынша діріл мен ортадан ауытқу CSS пиксельдерімен есептеледі.',
  },
  EN: {
    title: 'Gaze analytics', back: 'Back', start: 'Start comparison', next: 'Run second mode',
    standard: 'Previous filter', adaptive: 'Stabilized filter', ready: 'Ready to test', unavailable: 'Enable gaze tracking first.',
    instructions: 'Look at the center of the highlighted button until it activates.',
    target: 'Target', trial: 'Trial', of: 'of', stop: 'Stop', export: 'Export CSV',
    completed: 'Completed', errors: 'Wrong selections', misses: 'Misses', median: 'Median time', mean: 'Mean time', calibration: 'Calibration error', methodTitle: 'Methodology',
    fps: 'Mean FPS', validity: 'Valid frames', stability: 'Stability',
    jitter: 'Jitter', targetError: 'Distance from center', fixation: 'Time to fixation', pixels: 'px', milliseconds: 'ms',
    noData: 'No data', waiting: 'Waiting for gaze', saved: 'Result saved.',
    saveError: 'Could not save result.', exportError: 'Could not export CSV.',
    interrupted: 'Trial interrupted because conditions changed. Start the comparison again.',
    comparable: 'Both modes used the same settings, viewport, and target sequence.',
    notComparable: 'Trial conditions differ, so results cannot be compared.',
    method: 'Each run contains 8 targets with a 10-second limit. A wrong gaze selection counts as an error, and a timeout counts as a miss. Time to fixation ends after 200 ms of continuous gaze inside the target. On acquired targets, jitter and error use the final 700 ms of unsnapped gaze coordinates in CSS pixels.',
  },
};

interface ActiveTrial {
  id: string;
  pairId: string;
  algorithm: AnalyticsAlgorithm;
  sequence: number[];
  startedAtMs: number;
  targetStartedAtMs: number;
  index: number;
  errors: number;
  attempts: AnalyticsAttempt[];
  readings: AnalyticsReading[];
  viewport: { width: number; height: number };
  configuration: AnalyticsConfiguration;
  observation: TargetObservation;
}

interface TargetObservation {
  insideSince: number | null;
  fixationMs: number | null;
  offsets: { x: number; y: number; time: number }[];
}

const newObservation = (): TargetObservation => ({ insideSince: null, fixationMs: null, offsets: [] });

interface PairState {
  pairId: string;
  sequence: number[];
  first: AnalyticsAlgorithm;
  firstRun?: AnalyticsRun;
}

export interface AnalyticsScreenProps {
  language: Language;
  onBack: () => void;
  trackingReady: boolean;
  frameReading: AnalyticsFrame | null;
  configuration: AnalyticsConfiguration;
  onSetAlgorithm: (algorithm: AnalyticsAlgorithm | null) => void;
  runs: AnalyticsRun[];
  onSave: (run: AnalyticsRun) => void | Promise<void>;
  onExport: () => void | Promise<void>;
}

function randomSequence(): number[] {
  const sequence = Array.from({ length: 9 }, (_, index) => index);
  const random = new Uint32Array(9);
  crypto.getRandomValues(random);
  for (let i = sequence.length - 1; i > 0; i -= 1) {
    const j = random[i] % (i + 1);
    [sequence[i], sequence[j]] = [sequence[j], sequence[i]];
  }
  return sequence.slice(0, TARGET_COUNT);
}

function uuid(): string { return crypto.randomUUID(); }

export default function AnalyticsScreen({ language, onBack, trackingReady, frameReading, configuration,
  onSetAlgorithm, runs, onSave, onExport }: AnalyticsScreenProps) {
  const t = (key: string) => copy[language][key] ?? key;
  const [active, setActive] = useState<ActiveTrial | null>(null);
  const activeRef = useRef<ActiveTrial | null>(null);
  const [pair, setPair] = useState<PairState | null>(null);
  const [localSecondRun, setLocalSecondRun] = useState<AnalyticsRun | null>(null);
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(clock);
  const [saving, setSaving] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const targetGrid = useRef<HTMLDivElement>(null);
  const lastReadingTime = useRef<number | null>(null);
  const configKey = JSON.stringify(configuration);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);

  function updateActive(next: ActiveTrial | null) {
    activeRef.current = next;
    setActive(next);
  }

  function abort() {
    if (!activeRef.current) return;
    updateActive(null);
    setPair(null);
    setLocalSecondRun(null);
    onSetAlgorithm(null);
    setMessage(t('interrupted'));
  }

  useEffect(() => {
    if (!frameReading || !activeRef.current || frameReading.timestampMs === lastReadingTime.current) return;
    lastReadingTime.current = frameReading.timestampMs;
    const trial = activeRef.current;
    const { position, ...reading } = frameReading;
    const time = Math.round(performance.timeOrigin + reading.timestampMs);
    if (time < trial.targetStartedAtMs) return;
    if (trial.readings.length < 30000 && Number.isFinite(reading.fps)) trial.readings.push(reading);
    const bounds = targetGrid.current?.children[trial.sequence[trial.index]]?.getBoundingClientRect();
    const observation = trial.observation;
    const x = position ? position.x * trial.viewport.width : NaN;
    const y = position ? position.y * trial.viewport.height : NaN;
    if (!bounds || !reading.valid || !(x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom)) {
      observation.insideSince = null;
      observation.offsets.length = 0;
      return;
    }
    if (time - (observation.offsets.at(-1)?.time ?? -Infinity) > GAZE_MAX_AGE_MS) {
      observation.insideSince = time;
      observation.offsets.length = 0;
    }
    observation.offsets.push({ x: x - bounds.left - bounds.width / 2, y: y - bounds.top - bounds.height / 2, time });
    while (observation.offsets[0].time < time - JITTER_WINDOW_MS) observation.offsets.shift();
    if (observation.fixationMs === null && observation.insideSince !== null && observation.offsets.length >= 3 &&
      time - observation.insideSince >= FIXATION_CONFIRM_MS) {
      observation.fixationMs = time - trial.targetStartedAtMs;
    }
  }, [frameReading]);

  useEffect(() => {
    if (activeRef.current && !trackingReady) abort();
  }, [trackingReady]);

  useEffect(() => {
    if (activeRef.current) abort();
  }, [configKey]);

  useEffect(() => {
    const onResize = () => {
      const trial = activeRef.current;
      if (trial && (window.innerWidth !== trial.viewport.width || window.innerHeight !== trial.viewport.height)) abort();
    };
    const onVisibility = () => { if (document.hidden) abort(); };
    const onBlur = () => abort();
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      onSetAlgorithm(null);
    };
  }, []);

  async function finish(trial: ActiveTrial, attempts: AnalyticsAttempt[]) {
    const run: AnalyticsRun = {
      id: trial.id, pairId: trial.pairId, algorithm: trial.algorithm,
      startedAtMs: trial.startedAtMs, endedAtMs: clock(), viewport: trial.viewport,
      configuration: trial.configuration, targetSequence: trial.sequence, attempts, readings: trial.readings,
    };
    updateActive(null);
    setSaving(true);
    onSetAlgorithm(null);
    try {
      await onSave(run);
      setMessage(t('saved'));
      setPair((current) => current && current.pairId === trial.pairId
        ? { ...current, firstRun: current.firstRun ?? run } : current);
      if (pair?.firstRun) setLocalSecondRun(run);
    } catch {
      setPair(null);
      setMessage(t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  function advance(missed: boolean, acquiredAtMs: number | null) {
    const trial = activeRef.current;
    if (!trial) return;
    const attempt: AnalyticsAttempt = {
      targetIndex: trial.sequence[trial.index], startedAtMs: trial.targetStartedAtMs,
      acquiredAtMs, elapsedMs: acquiredAtMs === null ? null : acquiredAtMs - trial.targetStartedAtMs,
      errors: trial.errors, missed,
      ...(missed ? {} : { measurements: {
        ...summarizeFixation(trial.observation.offsets), fixationMs: trial.observation.fixationMs,
      } }),
    };
    const attempts = [...trial.attempts, attempt];
    if (trial.index === TARGET_COUNT - 1) {
      void finish(trial, attempts);
    } else {
      updateActive({ ...trial, attempts, index: trial.index + 1, targetStartedAtMs: clock(), errors: 0, observation: newObservation() });
    }
  }

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      const current = activeRef.current;
      if (!current) return;
      const tick = clock();
      setNow(tick);
      if (tick - current.targetStartedAtMs >= TARGET_TIMEOUT_MS) advance(true, null);
    }, 100);
    return () => window.clearInterval(timer);
  }, [active?.id]);

  function start(firstRun?: AnalyticsRun) {
    if (!trackingReady || activeRef.current || saving) return;
    if (firstRun && (window.innerWidth !== firstRun.viewport.width || window.innerHeight !== firstRun.viewport.height ||
      JSON.stringify(configuration) !== JSON.stringify(firstRun.configuration))) {
      setPair(null);
      setMessage(t('interrupted'));
      return;
    }
    const pairId = firstRun?.pairId ?? uuid();
    const sequence = firstRun?.targetSequence ?? randomSequence();
    const first = crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 'adaptive' : 'standard';
    const algorithm: AnalyticsAlgorithm = firstRun ? (firstRun.algorithm === 'standard' ? 'adaptive' : 'standard') : first;
    const startedAtMs = clock();
    if (!firstRun) setPair({ pairId, sequence, first });
    setMessage('');
    setMethodOpen(false);
    setLocalSecondRun(null);
    lastReadingTime.current = null;
    onSetAlgorithm(algorithm);
    updateActive({ id: uuid(), pairId, algorithm, sequence, startedAtMs, targetStartedAtMs: startedAtMs,
      index: 0, errors: 0, attempts: [], readings: [], observation: newObservation(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      configuration: { ...configuration },
    });
    setNow(startedAtMs);
  }

  function handleTargetClick(event: MouseEvent<HTMLButtonElement>, index: number) {
    if (event.currentTarget.dataset.gazeActivation !== 'true') return;
    const trial = activeRef.current;
    if (!trial) return;
    if (index === trial.sequence[trial.index]) advance(false, clock());
    else updateActive({ ...trial, errors: trial.errors + 1 });
  }

  const firstRun = pair?.firstRun;
  const secondRun = localSecondRun ?? runs.find((run) => run.pairId === pair?.pairId && run.algorithm !== firstRun?.algorithm);
  const comparable = firstRun && secondRun && comparableRuns(firstRun, secondRun);
  const latest = runs.at(-1);
  const displayRuns = firstRun ? secondRun ? [firstRun, secondRun] : [firstRun] : latest
    ? runs.filter((run) => run.id === latest.id || comparableRuns(run, latest)) : [];
  const remaining = active ? Math.max(0, Math.ceil((TARGET_TIMEOUT_MS - (now - active.targetStartedAtMs)) / 1000)) : 0;
  const fmt = (value: number | null, digits = 0) => value === null ? t('noData') : value.toFixed(digits);
  const unit = (value: number | null, label: string, digits = 0) => value === null ? t('noData') : `${fmt(value, digits)} ${t(label)}`;

  return <section className={`analytics-screen${active ? ' analytics-screen--trial' : ''}`}>
    <header className="analytics-head">
      <button type="button" className="analytics-action" data-gaze-id="analytics-back" onClick={() => { abort(); onBack(); }}>← {t('back')}</button>
      <h1 tabIndex={-1} ref={title}>{t('title')}</h1>
      <button type="button" className="analytics-action" data-gaze-id="analytics-export" disabled={!runs.length || !!active || saving}
        onClick={() => { void Promise.resolve(onExport()).catch(() => setMessage(t('exportError'))); }}>{t('export')}</button>
    </header>
    <p className="analytics-instructions">{t('instructions')}</p>
    <div className="analytics-status" role="status">{message || (trackingReady ? t('ready') : t('unavailable'))}</div>
    {active ? <>
      <div className="analytics-trial-head">
        <strong>{t('trial')}: {t(active.algorithm)} · {t('target')} {active.index + 1} {t('of')} {TARGET_COUNT}</strong>
        <span>{remaining} s</span>
        <button type="button" className="analytics-action" data-gaze-id="analytics-stop" onClick={abort}>{t('stop')}</button>
      </div>
      <div className="analytics-grid" ref={targetGrid}>
        {Array.from({ length: 9 }, (_, index) => <button type="button" key={index}
          data-gaze-id={`analytics-target-${index}`} className={`analytics-target ${active.sequence[active.index] === index ? 'analytics-target--active' : ''}`}
          aria-label={`${t('target')} ${index + 1}`} onClick={(event) => handleTargetClick(event, index)}>
          {active.sequence[active.index] === index ? '◎' : '·'}
        </button>)}
      </div>
    </> : <>
      <div className="analytics-controls">
        {(!firstRun || secondRun) && <button type="button" className="analytics-action analytics-action--primary" data-gaze-id="analytics-start"
          disabled={!trackingReady || saving} onClick={() => start()}>{t('start')}</button>}
        {firstRun && !secondRun && <button type="button" className="analytics-action analytics-action--primary" data-gaze-id="analytics-next"
          disabled={!trackingReady || saving} onClick={() => start(firstRun)}>{t('next')}: {t(firstRun.algorithm === 'standard' ? 'adaptive' : 'standard')}</button>}
        <button className="analytics-action" type="button" data-gaze-id="analytics-method" aria-expanded={methodOpen}
          onClick={() => setMethodOpen(!methodOpen)}>{t('methodTitle')}</button>
      </div>
      {methodOpen && <p className="analytics-method">{t('method')}</p>}
      {firstRun && secondRun && <p className="analytics-comparison" role="status">{comparable ? t('comparable') : t('notComparable')}</p>}
      {!methodOpen && displayRuns.length > 0 && <div className="analytics-results">
        {displayRuns.map((run) => {
          const summary = summarizeAnalyticsRun(run);
          return <section className="analytics-card" key={run.id}>
            <h2>{t(run.algorithm)}</h2>
            <dl>
              <div><dt>{t('completed')}</dt><dd>{summary.completed}/{summary.total} · {fmt(summary.successPercent, 1)}%</dd></div>
              <div><dt>{t('errors')}</dt><dd>{summary.errors}</dd></div>
              <div><dt>{t('misses')}</dt><dd>{summary.misses}</dd></div>
              <div><dt>{t('median')}</dt><dd>{unit(summary.medianAcquireMs, 'milliseconds')}</dd></div>
              <div><dt>{t('mean')}</dt><dd>{unit(summary.meanAcquireMs, 'milliseconds')}</dd></div>
              <div><dt>{t('fixation')}</dt><dd>{unit(summary.meanFixationMs, 'milliseconds')}</dd></div>
              <div><dt>{t('jitter')}</dt><dd>{unit(summary.meanJitterPx, 'pixels', 1)}</dd></div>
              <div><dt>{t('targetError')}</dt><dd>{unit(summary.meanTargetErrorPx, 'pixels', 1)}</dd></div>
              <div><dt>{t('calibration')}</dt><dd>{run.configuration.calibrationError === null ? t('noData') : `${fmt(run.configuration.calibrationError * 100, 1)}%`}</dd></div>
              <div><dt>{t('fps')}</dt><dd>{fmt(summary.meanFps, 1)}</dd></div>
              <div><dt>{t('validity')}</dt><dd>{fmt(summary.validFramePercent, 1)}%</dd></div>
              <div><dt>{t('stability')}</dt><dd>{fmt(summary.meanStability, 2)}</dd></div>
            </dl>
          </section>;
        })}
      </div>}
    </>}
  </section>;
}
