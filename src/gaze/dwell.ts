import { GAZE_DWELL_GRACE_MS, GAZE_MAX_AGE_MS, GAZE_MIN_CONFIDENCE, type GazePoint, type ScreenPoint } from './types';

export interface DwellState {
  activeId: string | null;
  progress: number;
  selectedId: string | null;
}

export class DwellSelector {
  private activeId: string | null = null;
  private startedAt = 0;
  private lockedId: string | null = null;
  private departureSince: number | null = null;
  private cooldownUntil = 0;
  private lastPoint: GazePoint | null = null;
  private screenAnchor: ScreenPoint | null = null;
  private screenDisarmed = false;
  private disarmDepartureSince: number | null = null;
  private lastSampleTimestamp = -Infinity;
  private lastValidAt = -Infinity;
  private interrupted = false;
  private lastProgress = 0;

  /** Call after navigation so a stationary gaze cannot activate the next screen. */
  disarm(anchor: ScreenPoint | null = this.lastPoint): void {
    this.activeId = null;
    this.screenAnchor = anchor;
    this.screenDisarmed = true;
    this.disarmDepartureSince = null;
    this.lastProgress = 0;
  }

  reset(): void {
    this.activeId = null;
    this.startedAt = 0;
    this.lockedId = null;
    this.departureSince = null;
    this.cooldownUntil = 0;
    this.lastPoint = null;
    this.screenAnchor = null;
    this.screenDisarmed = false;
    this.disarmDepartureSince = null;
    this.lastSampleTimestamp = -Infinity;
    this.lastValidAt = -Infinity;
    this.interrupted = false;
    this.lastProgress = 0;
  }

  update(point: GazePoint | null, targetId: string | null, nowMs: number, durationMs: number, allowBriefGap = false): DwellState {
    const empty: DwellState = { activeId: null, progress: 0, selectedId: null };
    if (!point || point.confidence < GAZE_MIN_CONFIDENCE || nowMs - point.timestampMs > GAZE_MAX_AGE_MS ||
      point.timestampMs > nowMs + 50 || ![point.x, point.y, point.confidence, point.timestampMs, nowMs, durationMs].every(Number.isFinite)) {
      this.departureSince = null;
      this.disarmDepartureSince = null;
      this.interrupted = true;
      if (allowBriefGap && nowMs - this.lastValidAt < GAZE_DWELL_GRACE_MS) {
        return { activeId: this.activeId, progress: this.lastProgress, selectedId: null };
      }
      this.activeId = null;
      this.lastProgress = 0;
      return empty;
    }
    if (point.timestampMs <= this.lastSampleTimestamp) {
      return { activeId: this.activeId, progress: this.lastProgress, selectedId: null };
    }
    const sampleGap = point.timestampMs - this.lastSampleTimestamp;
    const interrupted = this.interrupted || sampleGap > GAZE_MAX_AGE_MS;
    if (interrupted) {
      this.departureSince = null;
      this.disarmDepartureSince = null;
    }
    if (sampleGap > (allowBriefGap ? GAZE_DWELL_GRACE_MS : GAZE_MAX_AGE_MS) ||
      nowMs - this.lastValidAt > (allowBriefGap ? GAZE_DWELL_GRACE_MS : GAZE_MAX_AGE_MS)) {
      this.activeId = null;
      this.lastProgress = 0;
    } else if (this.activeId && interrupted) {
      // No time from a blink or missing frames contributes to activation.
      this.startedAt += nowMs - this.lastValidAt;
    }
    this.interrupted = false;
    this.lastValidAt = nowMs;
    this.lastSampleTimestamp = point.timestampMs;
    this.lastPoint = point;
    if (this.screenDisarmed) {
      if (!this.screenAnchor) this.screenAnchor = point;
      const distance = Math.hypot(point.x - this.screenAnchor.x, point.y - this.screenAnchor.y);
      if (distance < 0.035) this.disarmDepartureSince = null;
      else if (this.disarmDepartureSince === null) this.disarmDepartureSince = point.timestampMs;
      if (distance < 0.09 && (this.disarmDepartureSince === null ||
        point.timestampMs - this.disarmDepartureSince < 180)) return empty;
      this.screenAnchor = null;
      this.screenDisarmed = false;
      this.disarmDepartureSince = null;
      this.activeId = null;
      return empty;
    }
    if (this.lockedId) {
      if (targetId === this.lockedId) this.departureSince = null;
      else if (this.departureSince === null) this.departureSince = point.timestampMs;
      else if (point.timestampMs - this.departureSince >= 250) {
        this.lockedId = null;
        this.departureSince = null;
      }
    }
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
    this.departureSince = null;
    this.cooldownUntil = nowMs + 500;
    this.activeId = null;
    this.lastProgress = 0;
    return { activeId: null, progress: 0, selectedId: targetId };
  }
}
