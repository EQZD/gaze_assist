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
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export type { CalibrationProfile } from '../../electron/calibrationSchema';
