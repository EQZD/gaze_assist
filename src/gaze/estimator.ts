import { CALIBRATION_VERSION } from '../../electron/calibrationSchema';
import type { CalibrationProfile, GazePoint, GazeSample } from './types';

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

  reset(): void {
    this.previous = null;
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
    if (!this.previous || nowMs - this.previous.timestampMs > 180) {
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
      timestampMs: sample.timestampMs,
    };
    this.previous = smoothed;
    return smoothed;
  }
}
