import type { GazePoint, ScreenPoint } from './types';

export interface DwellState {
  activeId: string | null;
  progress: number;
  selectedId: string | null;
}

export class DwellSelector {
  private activeId: string | null = null;
  private startedAt = 0;
  private lockedId: string | null = null;
  private cooldownUntil = 0;
  private lastPoint: GazePoint | null = null;
  private screenAnchor: ScreenPoint | null = null;
  private screenDisarmed = false;
  private lastSampleTimestamp = -Infinity;
  private lastProgress = 0;

  /** Call after navigation so a stationary gaze cannot activate the next screen. */
  disarm(anchor: ScreenPoint | null = this.lastPoint): void {
    this.activeId = null;
    this.screenAnchor = anchor;
    this.screenDisarmed = true;
    this.lastProgress = 0;
  }

  reset(): void {
    this.activeId = null;
    this.startedAt = 0;
    this.lockedId = null;
    this.cooldownUntil = 0;
    this.lastPoint = null;
    this.screenAnchor = null;
    this.screenDisarmed = false;
    this.lastSampleTimestamp = -Infinity;
    this.lastProgress = 0;
  }

  update(point: GazePoint | null, targetId: string | null, nowMs: number, durationMs: number): DwellState {
    const empty: DwellState = { activeId: null, progress: 0, selectedId: null };
    if (!point || point.confidence < 0.48 || nowMs - point.timestampMs > 180 ||
      point.timestampMs > nowMs + 50 || ![point.x, point.y, point.confidence, point.timestampMs, nowMs, durationMs].every(Number.isFinite)) {
      this.activeId = null;
      this.lastProgress = 0;
      return empty;
    }
    if (point.timestampMs <= this.lastSampleTimestamp) {
      return { activeId: this.activeId, progress: this.lastProgress, selectedId: null };
    }
    if (point.timestampMs - this.lastSampleTimestamp > 180) {
      this.activeId = null;
      this.lastProgress = 0;
    }
    this.lastSampleTimestamp = point.timestampMs;
    this.lastPoint = point;
    if (this.screenDisarmed) {
      if (!this.screenAnchor) this.screenAnchor = point;
      if (Math.hypot(point.x - this.screenAnchor.x, point.y - this.screenAnchor.y) < 0.09) return empty;
      this.screenAnchor = null;
      this.screenDisarmed = false;
      this.activeId = null;
      return empty;
    }
    if (targetId !== this.lockedId) this.lockedId = null;
    if (nowMs < this.cooldownUntil || !targetId || targetId === this.lockedId) {
      this.activeId = null;
      this.lastProgress = 0;
      return empty;
    }
    if (targetId !== this.activeId) {
      this.activeId = targetId;
      this.startedAt = nowMs;
      this.lastProgress = 0;
      return { activeId: targetId, progress: 0, selectedId: null };
    }
    const safeDuration = Math.max(500, Math.min(5000, durationMs));
    const progress = Math.min(1, Math.max(0, (nowMs - this.startedAt) / safeDuration));
    if (progress < 1) {
      this.lastProgress = progress;
      return { activeId: targetId, progress, selectedId: null };
    }
    this.lockedId = targetId;
    this.cooldownUntil = nowMs + 500;
    this.activeId = null;
    this.lastProgress = 0;
    return { activeId: null, progress: 0, selectedId: targetId };
  }
}
