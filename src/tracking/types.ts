export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface TrackingFrame {
  landmarks: Landmark[][];
  faceCount: number;
  brightness: number;
  imageAspectRatio: number;
  fps: number;
  timestamp: number;
}

export type WorkerMessage =
  | { type: 'ready' }
  | { type: 'frame'; frame: TrackingFrame; generation: number }
  | { type: 'error'; message: string; generation?: number };
