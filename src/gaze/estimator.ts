import { CALIBRATION_VERSION } from '../../electron/calibrationSchema';
import { GAZE_CALIBRATION_CONFIDENCE, GAZE_MAX_AGE_MS, GAZE_MIN_CONFIDENCE } from './types';
import type { CalibrationProfile, GazePoint, GazeSample } from './types';
import { OneEuro2D } from './stabilization';

export interface TrackingOptions {
  algorithm: 'standard' | 'adaptive';
  sensitivity: number;
  preset?: 'stable' | 'balanced' | 'fast';
}

export function predictGaze(sample: GazeSample, profile: CalibrationProfile): GazePoint {
  const features = [sample.x, sample.y, sample.headX, sample.headY, 1];
  const x = profile.coefficientsX.reduce((sum, value, index) => sum + value * features[index], 0);
  const y = profile.coefficientsY.reduce((sum, value, index) => sum + value * features[index], 0);
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    confidence: sample.confidence,
    timestampMs: sample.timestampMs,
  };
}

export class GazeEstimator {
  private previous: GazePoint | null = null;
  private previousRaw: GazePoint | null = null;
  private pendingJump: GazePoint | null = null;
  private rawHistory: GazePoint[] = [];
  private settledFrames = 0;
  private readonly filter = new OneEuro2D();
  private lastFrameTime = -Infinity;
  private lastResult: GazePoint | null = null;
  private stability: number | null = null;
  private options: TrackingOptions;

  constructor(options: TrackingOptions = { algorithm: 'standard', sensitivity: 1 }) {
    this.options = options;
  }

  setOptions(options: TrackingOptions): void {
    if (this.options.algorithm !== options.algorithm || this.options.sensitivity !== options.sensitivity || this.options.preset !== options.preset) this.reset();
    this.options = options;
  }

  getStability(): number | null { return this.stability; }

  private measureStability(previous: GazePoint | null, next: GazePoint | null, confidence: number): void {
    if (!previous || !next || next.timestampMs <= previous.timestampMs) {
      this.stability = null;
      return;
    }
    const seconds = Math.max(0.016, (next.timestampMs - previous.timestampMs) / 1000);
    const speed = Math.hypot(next.x - previous.x, next.y - previous.y) / seconds;
    this.stability = Math.max(0, Math.min(1, confidence * (1 - Math.min(1, speed / 3))));
  }

  reset(): void {
    this.previous = null;
    this.previousRaw = null;
    this.pendingJump = null;
    this.rawHistory.length = 0;
    this.settledFrames = 0;
    this.lastFrameTime = -Infinity;
    this.lastResult = null;
    this.stability = null;
  }

  update(sample: GazeSample | null, profile: CalibrationProfile | null, nowMs: number): GazePoint | null {
    if (!sample || profile?.version !== CALIBRATION_VERSION || sample.blink || sample.confidence < GAZE_MIN_CONFIDENCE ||
      nowMs - sample.timestampMs > GAZE_MAX_AGE_MS || sample.timestampMs > nowMs + 50 ||
      !Number.isFinite(nowMs) || ![sample.x, sample.y, sample.headX, sample.headY, sample.confidence, sample.timestampMs].every(Number.isFinite)) {
      this.reset();
      return null;
    }
    const poseShift = Math.hypot(sample.headX - profile.baselineHeadX, sample.headY - profile.baselineHeadY);
    if (poseShift > 0.24) {
      this.reset();
      return null;
    }
    if (sample.timestampMs < this.lastFrameTime) return null;
    if (sample.timestampMs === this.lastFrameTime) return this.lastResult;
    const point = predictGaze(sample, profile);
    const previous = this.previous;
    const next = this.options.algorithm === 'adaptive' ? this.updateAdaptive(sample, profile, point) : this.updateStandard(point);
    this.lastFrameTime = sample.timestampMs;
    this.lastResult = next;
    this.measureStability(previous, next, sample.confidence);
    return next;
  }

  private updateStandard(point: GazePoint): GazePoint | null {
    if (!this.previous || point.timestampMs - this.previous.timestampMs > GAZE_MAX_AGE_MS) {
      this.previous = point;
      return point;
    }
    const delta = Math.hypot(point.x - this.previous.x, point.y - this.previous.y);
    if (delta > 0.45) return null;
    const alpha = delta < 0.018 ? 0.12 : 0.34;
    const smoothed = {
      x: this.previous.x + alpha * (point.x - this.previous.x),
      y: this.previous.y + alpha * (point.y - this.previous.y),
      confidence: Math.min(point.confidence, this.previous.confidence * 0.7 + point.confidence * 0.3),
      timestampMs: point.timestampMs,
    };
    this.previous = smoothed;
    return smoothed;
  }

  private updateAdaptive(sample: GazeSample, profile: CalibrationProfile, point: GazePoint): GazePoint | null {
    const sensitivity = Number.isFinite(this.options.sensitivity)
      ? Math.max(0.5, Math.min(1.5, this.options.sensitivity)) : 1;
    const preset = this.options.preset ?? 'stable';
    const minCutoff = (preset === 'stable' ? 0.65 : preset === 'fast' ? 1.8 : 1.0) * sensitivity;
    const beta = (preset === 'stable' ? 2.2 : preset === 'fast' ? 5.5 : 3.5) * sensitivity;
    const deadZone = (preset === 'stable' ? 0.009 : preset === 'fast' ? 0.003 : 0.006) / sensitivity;
    // Head coordinates are already calibrated when their fitted coefficient is nonzero.
    // Correct only an unmodelled, small residual; never subtract the same feature twice.
    const headX = sample.headX - profile.baselineHeadX;
    const headY = sample.headY - profile.baselineHeadY;
    const faceX = sample.faceCenterX !== undefined && profile.baselineFaceCenterX !== undefined
      ? sample.faceCenterX - profile.baselineFaceCenterX : 0;
    const faceY = sample.faceCenterY !== undefined && profile.baselineFaceCenterY !== undefined
      ? sample.faceCenterY - profile.baselineFaceCenterY : 0;
    const compensated: GazePoint = {
      ...point,
      x: Math.max(0, Math.min(1, point.x - Math.max(-0.025, Math.min(0.025,
        (Math.abs(profile.coefficientsX[2]) < 1e-9 ? headX * 0.2 : 0) + faceX * 0.12)))),
      y: Math.max(0, Math.min(1, point.y - Math.max(-0.025, Math.min(0.025,
        (Math.abs(profile.coefficientsY[3]) < 1e-9 ? headY * 0.2 : 0) + faceY * 0.12)))),
    };
    if (!this.previous || !this.previousRaw || sample.timestampMs <= this.previous.timestampMs ||
      sample.timestampMs - this.previous.timestampMs > GAZE_MAX_AGE_MS) {
      this.reset();
      this.filter.reset(compensated.x, compensated.y, sample.timestampMs);
      this.previous = { ...compensated, fixated: false };
      this.previousRaw = compensated;
      this.rawHistory = [compensated];
      return this.previous;
    }
    // Two consistent frames confirm a large saccade; one isolated frame clears dwell.
    const jump = Math.hypot(compensated.x - this.previousRaw.x, compensated.y - this.previousRaw.y);
    if (this.pendingJump) {
      const confirmed = Math.hypot(compensated.x - this.pendingJump.x, compensated.y - this.pendingJump.y) < 0.075;
      this.pendingJump = null;
      if (confirmed) {
        this.filter.reset(compensated.x, compensated.y, sample.timestampMs);
        this.previous = { ...compensated, fixated: false };
        this.previousRaw = compensated;
        this.rawHistory = [compensated];
        this.settledFrames = 0;
        return this.previous;
      }
      if (jump > 0.16) {
        this.pendingJump = compensated;
        this.settledFrames = 0;
        return null;
      }
    } else if (jump > 0.16) {
      this.pendingJump = compensated;
      this.settledFrames = 0;
      return null;
    }
    const rawMovement = Math.hypot(compensated.x - this.previousRaw.x, compensated.y - this.previousRaw.y);
    this.previousRaw = compensated;
    // Median only within the small fixation neighborhood; never median a saccade.
    const recent = this.rawHistory.slice(-2);
    const local = recent.length === 2 && rawMovement < 0.05 &&
      recent.every((p) => Math.hypot(compensated.x - p.x, compensated.y - p.y) < 0.05);
    const median = (a: number, b: number, c: number) => a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
    const inputX = local ? median(recent[0].x, recent[1].x, compensated.x) : compensated.x;
    const inputY = local ? median(recent[0].y, recent[1].y, compensated.y) : compensated.y;
    this.rawHistory = [...recent, compensated];
    const filtered = this.filter.update(inputX, inputY, sample.timestampMs, minCutoff, beta);
    const residual = Math.hypot(compensated.x - filtered.x, compensated.y - filtered.y);
    const filteredMovement = Math.hypot(filtered.x - this.previous.x, filtered.y - this.previous.y);
    const stable = rawMovement < 0.05 && filteredMovement < 0.025 && residual < 0.05 && sample.confidence >= GAZE_CALIBRATION_CONFIDENCE;
    const brieflyUnsteady = this.settledFrames === 3 && rawMovement < 0.075 && filteredMovement < 0.025 &&
      residual < 0.072 && sample.confidence >= GAZE_CALIBRATION_CONFIDENCE;
    this.settledFrames = stable ? Math.min(3, this.settledFrames + 1) : brieflyUnsteady ? 2 : 0;
    const fixated = this.settledFrames >= 2;
    const hold = fixated && Math.hypot(filtered.x - this.previous.x, filtered.y - this.previous.y) < deadZone;
    const smoothed: GazePoint = {
      x: hold ? this.previous.x : filtered.x,
      y: hold ? this.previous.y : filtered.y,
      confidence: point.confidence,
      timestampMs: sample.timestampMs,
      fixated,
    };
    this.previous = smoothed;
    return smoothed;
  }
}
