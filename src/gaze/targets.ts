import { GAZE_DWELL_GRACE_MS, GAZE_MAX_AGE_MS, GAZE_MIN_CONFIDENCE, type GazePoint } from './types';

export interface GazeTarget {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TargetState {
  targetId: string | null;
}

const ACQUIRE_MS = 200;
const MAX_GAP_PX = 16;
const HOLD_GAP_PX = 12;

function distance(target: GazeTarget, x: number, y: number): number {
  return Math.hypot(Math.max(target.left - x, 0, x - target.right),
    Math.max(target.top - y, 0, y - target.bottom));
}

/** Resolves a small miss near a control without enlarging its clickable area. */
export class TargetSelector {
  private candidateId: string | null = null;
  private candidateSince = 0;
  private lastTimestamp = -Infinity;
  private lastState: TargetState = { targetId: null };

  reset(): void {
    this.candidateId = null;
    this.candidateSince = 0;
    this.lastTimestamp = -Infinity;
    this.lastState = { targetId: null };
  }

  update(point: GazePoint | null, targets: readonly GazeTarget[], nowMs: number,
    width: number, height: number, allowBriefGap = false): TargetState {
    const empty: TargetState = { targetId: null };
    if (!point || point.confidence < GAZE_MIN_CONFIDENCE || !Number.isFinite(point.timestampMs) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
      !Number.isFinite(nowMs) || nowMs - point.timestampMs > GAZE_MAX_AGE_MS || point.timestampMs > nowMs + 50 ||
      width <= 0 || height <= 0 || !Number.isFinite(width) || !Number.isFinite(height)) {
      if (!allowBriefGap || !this.lastState.targetId || nowMs - this.lastTimestamp > GAZE_DWELL_GRACE_MS + GAZE_MAX_AGE_MS) this.reset();
      return empty;
    }
    if (point.timestampMs <= this.lastTimestamp) return this.lastState;
    if (point.timestampMs - this.lastTimestamp > (allowBriefGap && this.lastState.targetId ? GAZE_DWELL_GRACE_MS : GAZE_MAX_AGE_MS)) this.reset();
    this.lastTimestamp = point.timestampMs;
    const x = Math.min(width - 1, Math.max(0, point.x * width));
    const y = Math.min(height - 1, Math.max(0, point.y * height));
    let direct: GazeTarget | null = null;
    let nearest: GazeTarget | null = null;
    let nearestDistance = Infinity;
    let secondDistance = Infinity;
    let previous: GazeTarget | null = null;
    for (const target of targets) {
      if (target.right <= target.left || target.bottom <= target.top) continue;
      const d = distance(target, x, y);
      if (d === 0 && !direct) direct = target;
      if (target.id === this.candidateId) previous = target;
      if (d < nearestDistance) {
        secondDistance = nearestDistance;
        nearestDistance = d;
        nearest = target;
      } else if (d < secondDistance) secondDistance = d;
    }
    let choice = direct;
    if (direct && previous && direct.id !== previous.id && this.lastState.targetId === previous.id &&
      distance(previous, x, y) <= HOLD_GAP_PX &&
      Math.min(x - direct.left, direct.right - x, y - direct.top, direct.bottom - y) <= 4) {
      choice = previous;
    }
    if (!choice && previous && distance(previous, x, y) <= HOLD_GAP_PX) choice = previous;
    if (!choice && nearest && nearestDistance <= MAX_GAP_PX &&
      secondDistance - nearestDistance >= 3) choice = nearest;
    if (choice?.id !== this.candidateId) {
      this.candidateId = choice?.id ?? null;
      this.candidateSince = point.timestampMs;
    }
    const confirmed = !!choice && point.timestampMs - this.candidateSince >= ACQUIRE_MS;
    const targetId = confirmed && choice ? choice.id : null;
    // Remaining inside a target is the fixation test for dwell. The pointwise stability estimate is diagnostic.
    this.lastState = { targetId };
    return this.lastState;
  }
}
