import { useCallback, useEffect, useRef, useState } from 'react';
import { DwellSelector, GazeEstimator, type CalibrationProfile, type GazePoint, type GazeSample, type ScreenPoint, type TrackingOptions } from './gaze';

function gazeButton(x: number, y: number, previous: HTMLButtonElement | null, paused: boolean) {
  const eligible = (button: HTMLButtonElement | null) => button && !button.disabled &&
    (!paused || button.dataset.gazeId === 'resume-gaze') && button.getClientRects().length > 0;
  const direct = document.elementFromPoint(x, y)?.closest<HTMLButtonElement>('button[data-gaze-id]') ?? null;
  if (eligible(direct)) return direct;
  if (eligible(previous) && previous && !direct) {
    const bounds = previous.getBoundingClientRect();
    const margin = Math.min(12, bounds.height * 0.08);
    if (x >= bounds.left - margin && x <= bounds.right + margin &&
        y >= bounds.top - margin && y <= bounds.bottom + margin) return previous;
  }
  return null;
}

export function useGazeControl(sample: GazeSample | null, profile: CalibrationProfile | null, dwellMs: number, paused: boolean,
  options: TrackingOptions = { algorithm: 'standard', sensitivity: 1 }) {
  const estimator = useRef(new GazeEstimator());
  const dwell = useRef(new DwellSelector());
  const active = useRef<HTMLButtonElement | null>(null);
  const [point, setPoint] = useState<GazePoint | null>(null);
  const [stability, setStability] = useState<number | null>(null);
  const [observedAt, setObservedAt] = useState<number | null>(null);
  const clearProgress = useCallback(() => {
    active.current?.classList.remove('gaze-active');
    active.current?.style.removeProperty('--dwell');
    active.current = null;
  }, []);

  const disarmSelection = useCallback((anchor?: ScreenPoint | null) => {
    dwell.current.disarm(anchor);
    estimator.current.reset();
    clearProgress();
    setPoint(null);
    setStability(null);
  }, [clearProgress]);

  useEffect(() => {
    const suspend = () => disarmSelection();
    // Navigation or activation can replace the button under an unmoving gaze.
    document.addEventListener('click', suspend, true);
    window.addEventListener('blur', suspend);
    return () => {
      document.removeEventListener('click', suspend, true);
      window.removeEventListener('blur', suspend);
      clearProgress();
    };
  }, [clearProgress, disarmSelection]);

  useEffect(() => {
    const now = performance.now();
    estimator.current.setOptions(options);
    const next = document.hasFocus() ? estimator.current.update(sample, profile, now) : null;
    setPoint(next);
    setStability(next ? estimator.current.getStability() : null);
    setObservedAt(sample?.timestampMs ?? null);
    const button = next ? gazeButton(
      Math.min(innerWidth - 1, Math.max(0, next.x * innerWidth)),
      Math.min(innerHeight - 1, Math.max(0, next.y * innerHeight)), active.current, paused,
    ) : null;
    const state = dwell.current.update(next, button?.dataset.gazeId ?? null, now, dwellMs);
    if (active.current !== button || !state.activeId) clearProgress();
    if (state.activeId && button) {
      active.current = button;
      button.classList.add('gaze-active');
      button.style.setProperty('--dwell', String(state.progress));
    }
    if (state.selectedId && button?.dataset.gazeId === state.selectedId) {
      button.dataset.gazeActivation = 'true';
      try { button.click(); } finally { delete button.dataset.gazeActivation; }
    }
    if (!next) return;
    const timeout = window.setTimeout(() => {
      dwell.current.update(null, null, performance.now(), dwellMs);
      estimator.current.reset();
      clearProgress();
      setPoint(null);
      setStability(null);
    }, Math.max(0, next.timestampMs + 180 - performance.now()));
    return () => window.clearTimeout(timeout);
  }, [sample, profile, dwellMs, paused, options.algorithm, options.sensitivity, clearProgress]);
  return { point, stability, observedAt, disarmSelection };
}
