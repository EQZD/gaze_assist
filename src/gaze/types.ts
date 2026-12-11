export interface Landmark {
  x: number;
  y: number;
  z?: number;
}

export interface GazeSample {
  x: number;
  y: number;
  headX: number;
  headY: number;
  faceCenterX?: number;
  faceCenterY?: number;
  faceScale?: number;
  openness: number;
  confidence: number;
  blink: boolean;
  timestampMs: number;
}

export interface GazePoint {
  x: number;
  y: number;
  confidence: number;
  timestampMs: number;
  /** Adaptive tracking has observed a settled fixation. Undefined for legacy points. */
  fixated?: boolean;
}

export const GAZE_MAX_AGE_MS = 180;
export const GAZE_DWELL_GRACE_MS = 500;
export const GAZE_CURSOR_HOLD_MS = 900;
export const GAZE_MIN_CONFIDENCE = 0.48;
export const GAZE_CALIBRATION_CONFIDENCE = 0.58;

export interface ScreenPoint {
  x: number;
  y: number;
}

export type { CalibrationProfile } from '../../electron/calibrationSchema';
