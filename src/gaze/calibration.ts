import { CALIBRATION_VERSION } from '../../electron/calibrationSchema';
import type { CalibrationProfile, GazeSample, ScreenPoint } from './types';
import { GAZE_CALIBRATION_CONFIDENCE, GAZE_MAX_AGE_MS } from './types';
import { predictGaze } from './estimator';

export const CALIBRATION_TARGETS: ScreenPoint[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.12, y: 0.12 },
  { x: 0.88, y: 0.12 },
  { x: 0.12, y: 0.88 },
  { x: 0.88, y: 0.88 },
];
export const NINE_CALIBRATION_TARGETS: ScreenPoint[] = [
  ...CALIBRATION_TARGETS,
  { x: 0.5, y: 0.12 }, { x: 0.5, y: 0.88 },
  { x: 0.12, y: 0.5 }, { x: 0.88, y: 0.5 },
];
export const VALIDATION_TARGETS: ScreenPoint[] = [
  { x: 0.25, y: 0.3 },
  { x: 0.75, y: 0.7 },
];
const MAX_HOLDOUT_ERROR = 0.085;
const SETTLE_MS = 500;
const MIN_OBSERVATION_MS = 360;
const MAX_CALIBRATION_GAP_MS = 400;
const SAMPLES_PER_TARGET = 12;

export type CalibrationPhase = 'calibrating' | 'validating' | 'complete' | 'failed';

export interface CalibrationState {
  phase: CalibrationPhase;
  target: ScreenPoint | null;
  targetIndex: number;
  targetCount: number;
  progress: number;
  message: string;
  profile: CalibrationProfile | null;
}

function median(values: number[]): number {
  const sorted = values.sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

function summarize(samples: GazeSample[]): GazeSample {
  const center = (key: 'x' | 'y' | 'headX' | 'headY' | 'openness' | 'confidence') =>
    median(samples.map((sample) => sample[key]));
  const face = samples.every((sample) => sample.faceCenterX !== undefined && sample.faceCenterY !== undefined && sample.faceScale !== undefined)
    ? {
      faceCenterX: median(samples.map((sample) => sample.faceCenterX!)),
      faceCenterY: median(samples.map((sample) => sample.faceCenterY!)),
      faceScale: median(samples.map((sample) => sample.faceScale!)),
    } : {};
  return {
    x: center('x'), y: center('y'), headX: center('headX'), headY: center('headY'),
    openness: center('openness'), confidence: center('confidence'), blink: false,
    timestampMs: samples[samples.length - 1].timestampMs,
    ...face,
  };
}

function stableFixation(samples: GazeSample[]): GazeSample | null {
  const center = summarize(samples);
  const consistent = samples.filter((sample) => {
    const irisDistance = Math.hypot((sample.x - center.x) / 0.016, (sample.y - center.y) / 0.022);
    const poseDistance = Math.hypot(sample.headX - center.headX, sample.headY - center.headY);
    return irisDistance < 1 && poseDistance < 0.06;
  });
  return consistent.length >= Math.ceil(samples.length * 0.8) ? summarize(consistent) : null;
}

function solve(matrix: number[][], output: number[]): number[] | null {
  const rows = matrix.map((row, index) => [...row, output[index]]);
  for (let column = 0; column < output.length; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < rows.length; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[pivot], rows[column]] = [rows[column], rows[pivot]];
    const divisor = rows[column][column];
    for (let index = column; index <= output.length; index += 1) rows[column][index] /= divisor;
    for (let row = 0; row < rows.length; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let index = column; index <= output.length; index += 1) rows[row][index] -= factor * rows[column][index];
    }
  }
  return rows.map((row) => row[output.length]);
}

function fitProfile(
  samples: GazeSample[], targets: ScreenPoint[], cameraId: string, screenWidth: number, screenHeight: number,
): CalibrationProfile | null {
  const leftX = (samples[1].x + samples[3].x) / 2;
  const rightX = (samples[2].x + samples[4].x) / 2;
  const topY = (samples[1].y + samples[2].y) / 2;
  const bottomY = (samples[3].y + samples[4].y) / 2;
  if (Math.abs(rightX - leftX) < 0.025 || Math.abs(bottomY - topY) < 0.025) return null;
  const observed = samples.map((sample) => [sample.x, sample.y, sample.headX, sample.headY]);
  const centers = observed[0].map((_, i) => median(observed.map((row) => row[i])));
  const scales = centers.map((center, i) => i < 2
    ? Math.max(0.01, Math.sqrt(observed.reduce((sum, row) => sum + (row[i] - center) ** 2, 0) / observed.length))
    : 0.1);
  const features = observed.map((row) => [...row.map((value, i) => (value - centers[i]) / scales[i]), 1]);
  // Nearly collinear iris responses cannot independently locate both screen axes.
  const xEnergy = features.reduce((sum, [x]) => sum + x * x, 0);
  const yEnergy = features.reduce((sum, [, y]) => sum + y * y, 0);
  const cross = features.reduce((sum, [x, y]) => sum + x * y, 0);
  if (cross * cross > 0.9 * xEnergy * yEnergy) return null;
  // With only five targets, the head columns otherwise absorb noise or become a proxy for the target.
  const penalty = [0.018, 0.018, 0.8, 0.8, 0];
  const normal = Array.from({ length: 5 }, (_, row) => Array.from({ length: 5 }, (_, column) =>
    features.reduce((total, feature) => total + feature[row] * feature[column], 0) + (row === column ? penalty[row] : 0)));
  const fit = (axis: 'x' | 'y'): CalibrationProfile['coefficientsX'] | null => {
    const normalized = solve(normal, Array.from({ length: 5 }, (_, row) =>
      features.reduce((total, feature, index) => total + feature[row] * targets[index][axis], 0)));
    if (!normalized) return null;
    const [x, y, headX, headY] = scales.map((scale, i) => normalized[i] / scale);
    return [x, y, headX, headY, normalized[4] - x * centers[0] - y * centers[1] - headX * centers[2] - headY * centers[3]];
  };
  const coefficientsX = fit('x');
  const coefficientsY = fit('y');
  if (!coefficientsX || !coefficientsY || [...coefficientsX, ...coefficientsY].some((value) => !Number.isFinite(value) || Math.abs(value) > 100)) return null;
  return {
    version: CALIBRATION_VERSION, cameraId, screenWidth, screenHeight, createdAt: Date.now(),
    coefficientsX, coefficientsY,
    baselineHeadX: samples[0].headX, baselineHeadY: samples[0].headY,
    ...(samples[0].faceCenterX !== undefined && samples[0].faceCenterY !== undefined && samples[0].faceScale !== undefined
      ? { baselineFaceCenterX: samples[0].faceCenterX, baselineFaceCenterY: samples[0].faceCenterY, baselineFaceScale: samples[0].faceScale }
      : {}),
    validationError: 0,
  };
}

export function calibrationNeedsRepeat(
  profile: CalibrationProfile, cameraId: string, screenWidth: number, screenHeight: number,
): boolean {
  return profile.version !== CALIBRATION_VERSION || profile.cameraId !== cameraId || profile.screenWidth !== screenWidth ||
    profile.screenHeight !== screenHeight || profile.validationError > MAX_HOLDOUT_ERROR;
}

export function calibrationPoseChanged(profile: CalibrationProfile, sample: GazeSample): boolean {
  if (Math.hypot(sample.headX - profile.baselineHeadX, sample.headY - profile.baselineHeadY) > 0.14) return true;
  if (profile.baselineFaceCenterX === undefined || profile.baselineFaceCenterY === undefined ||
    profile.baselineFaceScale === undefined || sample.faceCenterX === undefined ||
    sample.faceCenterY === undefined || sample.faceScale === undefined) return false;
  return Math.hypot(sample.faceCenterX - profile.baselineFaceCenterX, sample.faceCenterY - profile.baselineFaceCenterY) > 0.12 ||
    Math.abs(sample.faceScale / profile.baselineFaceScale - 1) > 0.25;
}

export class CalibrationSession {
  private index = 0;
  private phase: CalibrationPhase = 'calibrating';
  private stableSince: number | null = null;
  private samples: GazeSample[] = [];
  private calibrationSamples: GazeSample[] = [];
  private largestValidationError = 0;
  private retryingValidation = false;
  private retakingPoint = false;
  private candidate: CalibrationProfile | null = null;
  private message = 'Смотрите на точку';
  private lastSampleTimestamp = -Infinity;
  private targets: ScreenPoint[];
  private pattern: 'five' | 'nine' | 'quick';
  private previous: CalibrationProfile | null;

  constructor(private cameraId: string, private screenWidth: number, private screenHeight: number,
    options: { pattern?: 'five' | 'nine' | 'quick'; previous?: CalibrationProfile } = {}) {
    this.pattern = options.pattern ?? 'five';
    this.targets = this.pattern === 'nine' ? NINE_CALIBRATION_TARGETS : this.pattern === 'quick' ? [CALIBRATION_TARGETS[0]] : CALIBRATION_TARGETS;
    this.previous = options.previous ?? null;
    if (this.pattern === 'quick' && (!this.previous || calibrationNeedsRepeat(this.previous, cameraId, screenWidth, screenHeight))) {
      this.phase = 'failed';
      this.message = 'Для быстрой коррекции нужна действующая калибровка этой камеры и экрана.';
    }
  }

  getState(): CalibrationState {
    const targets = this.phase === 'calibrating' ? this.targets : VALIDATION_TARGETS;
    return {
      phase: this.phase,
      target: this.phase === 'complete' || this.phase === 'failed' ? null : targets[this.index],
      targetIndex: this.index,
      targetCount: targets.length,
      progress: Math.min(1, this.samples.length / SAMPLES_PER_TARGET),
      message: this.message,
      profile: this.phase === 'complete' ? this.candidate : null,
    };
  }

  add(sample: GazeSample | null, nowMs: number): CalibrationState {
    if (this.phase === 'complete' || this.phase === 'failed') return this.getState();
    if (!Number.isFinite(nowMs)) return this.getState();
    if (!sample || sample.blink || sample.confidence < GAZE_CALIBRATION_CONFIDENCE || nowMs - sample.timestampMs > GAZE_MAX_AGE_MS ||
      sample.timestampMs > nowMs + 50 || ![sample.x, sample.y, sample.headX, sample.headY, sample.confidence, sample.timestampMs,
        sample.faceCenterX ?? 0, sample.faceCenterY ?? 0, sample.faceScale ?? 1].every(Number.isFinite)) {
      if (!sample || nowMs - this.lastSampleTimestamp > MAX_CALIBRATION_GAP_MS) this.resetCapture();
      this.message = 'Найдите лицо и смотрите на точку';
      return this.getState();
    }
    if (sample.timestampMs <= this.lastSampleTimestamp) return this.getState();
    if (sample.timestampMs - this.lastSampleTimestamp > MAX_CALIBRATION_GAP_MS) this.resetCapture();
    this.lastSampleTimestamp = sample.timestampMs;
    if (this.stableSince === null) {
      this.stableSince = sample.timestampMs;
      this.message = this.retryingValidation || this.retakingPoint ? 'Повторяем эту точку. Смотрите в её центр.' : 'Удерживайте взгляд на центре точки';
      return this.getState();
    }
    if (sample.timestampMs - this.stableSince < SETTLE_MS) return this.getState();
    this.samples.push(sample);
    if (this.samples.length < SAMPLES_PER_TARGET || sample.timestampMs - this.samples[0].timestampMs < MIN_OBSERVATION_MS) return this.getState();
    const fixation = stableFixation(this.samples);
    if (!fixation) {
      this.resetCapture();
      this.message = 'Держите голову неподвижно';
      return this.getState();
    }

    if (this.phase === 'calibrating') {
      this.calibrationSamples[this.index] = fixation;
      if (this.retakingPoint || this.index + 1 === this.targets.length) {
        if (this.pattern === 'quick' && this.previous) {
          const measured = predictGaze(fixation, this.previous);
          const offsetX = this.targets[0].x - measured.x;
          const offsetY = this.targets[0].y - measured.y;
          this.candidate = {
            ...this.previous,
            coefficientsX: [...this.previous.coefficientsX.slice(0, 4), this.previous.coefficientsX[4] + offsetX] as CalibrationProfile['coefficientsX'],
            coefficientsY: [...this.previous.coefficientsY.slice(0, 4), this.previous.coefficientsY[4] + offsetY] as CalibrationProfile['coefficientsY'],
            baselineHeadX: fixation.headX, baselineHeadY: fixation.headY,
            ...(fixation.faceCenterX !== undefined && fixation.faceCenterY !== undefined && fixation.faceScale !== undefined
              ? { baselineFaceCenterX: fixation.faceCenterX, baselineFaceCenterY: fixation.faceCenterY, baselineFaceScale: fixation.faceScale } : {}),
            createdAt: Date.now(), validationError: 0,
          };
          if (Math.hypot(offsetX, offsetY) > 0.18 ||
            [...this.candidate.coefficientsX, ...this.candidate.coefficientsY].some((value) => !Number.isFinite(value) || Math.abs(value) >= 100)) {
            this.candidate = null;
          }
        } else {
          this.candidate = fitProfile(this.calibrationSamples, this.targets, this.cameraId, this.screenWidth, this.screenHeight);
          if (this.candidate) {
            const fitted = this.candidate;
            let worst = MAX_HOLDOUT_ERROR;
            let worstIndex = -1;
            for (const [index, measurement] of this.calibrationSamples.entries()) {
              const expected = this.targets[index];
              const position = predictGaze(measurement, fitted);
              const error = Math.hypot(position.x - expected.x, position.y - expected.y);
              if (error > worst) { worst = error; worstIndex = index; }
            }
            if (worstIndex !== -1) {
              this.candidate = null;
              if (!this.retakingPoint) {
                this.retakingPoint = true;
                this.index = worstIndex;
                this.resetCapture();
                this.message = 'Повторяем эту точку. Смотрите в её центр.';
                return this.getState();
              }
            }
          }
        }
        if (!this.candidate) {
          this.phase = 'failed';
          this.message = 'Недостаточно различаются направления взгляда. Повторите калибровку.';
        } else {
          this.phase = 'validating';
          this.index = 0;
          this.message = 'Проверка точности';
        }
      } else this.index += 1;
    } else if (this.candidate) {
      const point = predictGaze(fixation, this.candidate);
      const target = VALIDATION_TARGETS[this.index];
      const horizontal = Math.abs(point.x - target.x);
      const vertical = Math.abs(point.y - target.y);
      const error = Math.hypot(horizontal, vertical);
      if (error > MAX_HOLDOUT_ERROR) {
        if (this.retryingValidation) {
          this.phase = 'failed';
          this.message = `Смещение на контрольной точке — ${Math.round(horizontal * this.screenWidth)} пкс по горизонтали и ${Math.round(vertical * this.screenHeight)} пкс по вертикали. При повторе держите голову неподвижно и смотрите в центр точки.`;
        } else {
          this.retryingValidation = true;
          this.message = 'Повторяем эту точку. Смотрите в её центр.';
        }
      } else {
        this.retryingValidation = false;
        this.largestValidationError = Math.max(this.largestValidationError, error);
        this.index += 1;
        if (this.index === VALIDATION_TARGETS.length) {
          this.candidate.validationError = this.largestValidationError;
          this.phase = 'complete';
          this.message = 'Калибровка завершена';
        } else this.message = 'Смотрите на следующую точку';
      }
    }
    this.resetCapture();
    return this.getState();
  }

  private resetCapture(): void {
    this.samples = [];
    this.stableSince = null;
  }
}
