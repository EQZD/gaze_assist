import { CALIBRATION_VERSION } from '../../electron/calibrationSchema';
import type { CalibrationProfile, GazePoint, GazeSample } from './types';

export interface TrackingOptions {
  algorithm: 'standard' | 'adaptive';
  sensitivity: number;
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
  private stability: number | null = null;
  private options: TrackingOptions;

  constructor(options: TrackingOptions = { algorithm: 'standard', sensitivity: 1 }) {
    this.options = options;
  }

  setOptions(options: TrackingOptions): void {
    if (this.options.algorithm !== options.algorithm || this.options.sensitivity !== options.sensitivity) this.reset();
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
    this.stability = null;
  }

  update(sample: GazeSample | null, profile: CalibrationProfile | null, nowMs: number): GazePoint | null {
    if (!sample || profile?.version !== CALIBRATION_VERSION || sample.blink || sample.confidence < 0.48 ||
      nowMs - sample.timestampMs > 180 || sample.timestampMs > nowMs + 50 ||
      !Number.isFinite(nowMs) || ![sample.x, sample.y, sample.headX, sample.headY, sample.confidence, sample.timestampMs].every(Number.isFinite)) {
      this.reset();
      return null;
    }
    const poseShift = Math.hypot(sample.headX - profile.baselineHeadX, sample.headY - profile.baselineHeadY);
    if (poseShift > 0.24) {
      this.reset();
      return null;
    }
    const point = predictGaze(sample, profile);
    if (this.options.algorithm === 'adaptive') {
      const previous = this.previous;
      const next = this.updateAdaptive(sample, profile, point, nowMs);
      this.measureStability(previous, next, sample.confidence);
      return next;
    }
    if (!this.previous || nowMs - this.previous.timestampMs > 180) {
      this.previous = point;
      this.stability = null;
      return point;
    }
    const delta = Math.hypot(point.x - this.previous.x, point.y - this.previous.y);
    if (delta > 0.45) { this.stability = null; return null; }
    const alpha = delta < 0.018 ? 0.12 : 0.34;
    const smoothed = {
      x: this.previous.x + alpha * (point.x - this.previous.x),
      y: this.previous.y + alpha * (point.y - this.previous.y),
      confidence: Math.min(point.confidence, this.previous.confidence * 0.7 + point.confidence * 0.3),
      timestampMs: sample.timestampMs,
    };
    this.measureStability(this.previous, smoothed, sample.confidence);
    this.previous = smoothed;
    return smoothed;
  }

  private updateAdaptive(sample: GazeSample, profile: CalibrationProfile, point: GazePoint, nowMs: number): GazePoint | null {
    const sensitivity = Number.isFinite(this.options.sensitivity)
      ? Math.max(0.5, Math.min(1.5, this.options.sensitivity)) : 1;
    // A bounded visual offset absorbs small camera-relative head translations.
    const headX = sample.headX - profile.baselineHeadX;
    const headY = sample.headY - profile.baselineHeadY;
    const faceX = sample.faceCenterX !== undefined && profile.baselineFaceCenterX !== undefined
      ? sample.faceCenterX - profile.baselineFaceCenterX : 0;
    const faceY = sample.faceCenterY !== undefined && profile.baselineFaceCenterY !== undefined
      ? sample.faceCenterY - profile.baselineFaceCenterY : 0;
    const compensated: GazePoint = {
      ...point,
      x: Math.max(0, Math.min(1, point.x - Math.max(-0.06, Math.min(0.06, headX * 0.25 + faceX * 0.2)))),
      y: Math.max(0, Math.min(1, point.y - Math.max(-0.06, Math.min(0.06, headY * 0.25 + faceY * 0.2)))),
    };
    if (!this.previous || !this.previousRaw || sample.timestampMs <= this.previous.timestampMs ||
      nowMs - this.previous.timestampMs > 180) {
      this.previous = compensated;
      this.previousRaw = compensated;
      return compensated;
    }
    const movement = Math.hypot(compensated.x - this.previousRaw.x, compensated.y - this.previousRaw.y);
    this.previousRaw = compensated;
    if (movement > 0.2 * sensitivity) {
      this.reset();
      return null;
    }
    const alpha = Math.max(0.1, Math.min(0.82, (0.16 + movement * 5) * sensitivity));
    const residual = Math.hypot(compensated.x - this.previous.x, compensated.y - this.previous.y);
    const fixationQuality = sample.confidence * (1 - Math.min(1, residual / (0.10 * sensitivity)));
    const smoothed: GazePoint = {
      x: this.previous.x + alpha * (compensated.x - this.previous.x),
      y: this.previous.y + alpha * (compensated.y - this.previous.y),
      confidence: fixationQuality < 0.35 ? Math.min(point.confidence, 0.47) : point.confidence,
      timestampMs: sample.timestampMs,
    };
    this.previous = smoothed;
    return smoothed;
  }
}
