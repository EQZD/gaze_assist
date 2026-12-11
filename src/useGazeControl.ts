import { useCallback, useEffect, useRef, useState } from 'react';
import { DwellSelector, GazeEstimator, type CalibrationProfile, type GazePoint, type GazeSample, type ScreenPoint, type TrackingOptions } from './gaze';
import { TargetSelector, type GazeTarget } from './gaze/targets';
import { GAZE_CURSOR_HOLD_MS, GAZE_DWELL_GRACE_MS, GAZE_MAX_AGE_MS } from './gaze/types';

function reachableButtons(paused: boolean): { target: GazeTarget; button: HTMLButtonElement }[] {
  const result: { target: GazeTarget; button: HTMLButtonElement }[] = [];
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-gaze-id]')) {
    if (result.length >= 180) break;
    if (button.disabled || !button.isConnected || button.closest('[inert], [aria-hidden="true"]') ||
      (paused && button.dataset.gazeId !== 'resume-gaze')) continue;
    const rect = button.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8 || rect.right <= 0 || rect.bottom <= 0 ||
      rect.left >= innerWidth || rect.top >= innerHeight) continue;
    result.push({ button, target: { id: button.dataset.gazeId!, left: rect.left, top: rect.top,
      right: rect.right, bottom: rect.bottom } });
  }
  return result;
}

export function useGazeControl(sample: GazeSample | null, profile: CalibrationProfile | null, dwellMs: number, paused: boolean,
  options: TrackingOptions = { algorithm: 'standard', sensitivity: 1 }, allowBriefGap = true) {
  const estimator = useRef<GazeEstimator | null>(null);
  const dwell = useRef<DwellSelector | null>(null);
  const selector = useRef<TargetSelector | null>(null);
  const selectionContext = useRef<string | null>(null);
  if (!estimator.current) estimator.current = new GazeEstimator();
  if (!dwell.current) dwell.current = new DwellSelector();
  if (!selector.current) selector.current = new TargetSelector();
  const active = useRef<HTMLButtonElement | null>(null);
  const [point, setPoint] = useState<GazePoint | null>(null);
  const [cursorPoint, setCursorPoint] = useState<ScreenPoint | null>(null);
  const cursorExpiry = useRef<number | undefined>(undefined);
  const lastAutomaticFrame = useRef({ timestamp: -Infinity, receivedAt: -Infinity });
  const [stability, setStability] = useState<number | null>(null);
  const [observedAt, setObservedAt] = useState<number | null>(null);
  const clearProgress = useCallback(() => {
    active.current?.classList.remove('gaze-active');
    active.current?.style.removeProperty('--dwell');
    active.current = null;
  }, []);

  const disarmSelection = useCallback((anchor?: ScreenPoint | null) => {
    dwell.current?.disarm(anchor);
    selector.current?.reset();
    clearProgress();
  }, [clearProgress]);

  useEffect(() => {
    const suspend = () => disarmSelection();
    const blur = () => {
      disarmSelection();
      estimator.current?.reset();
      setPoint(null);
      setStability(null);
      window.clearTimeout(cursorExpiry.current);
      setCursorPoint(null);
    };
    // Navigation or activation can replace the button under an unmoving gaze.
    document.addEventListener('click', suspend, true);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('click', suspend, true);
      window.removeEventListener('blur', blur);
      window.clearTimeout(cursorExpiry.current);
      clearProgress();
    };
  }, [clearProgress, disarmSelection]);

  useEffect(() => {
    const now = performance.now();
    const context = [profile?.version ?? '', profile?.cameraId ?? '', profile?.createdAt ?? '',
      profile?.screenWidth ?? '', profile?.screenHeight ?? '', options.algorithm,
      options.sensitivity, options.preset ?? '', dwellMs, paused].join('|');
    if (selectionContext.current !== null && selectionContext.current !== context) {
      if (point) dwell.current!.disarm(point);
      selector.current!.reset();
      estimator.current!.reset();
      clearProgress();
    }
    selectionContext.current = context;
    estimator.current!.setOptions(options);
    const focused = document.hasFocus();
    const mayResume = focused && !!profile && allowBriefGap;
    const next = focused ? estimator.current!.update(sample, profile, now) : null;
    setPoint(next);
    setStability(next ? estimator.current!.getStability() : null);
    setObservedAt(sample?.timestampMs ?? null);
    if (next && next.timestampMs !== lastAutomaticFrame.current.timestamp) {
      lastAutomaticFrame.current = { timestamp: next.timestampMs, receivedAt: now };
      setCursorPoint({ x: next.x, y: next.y });
      window.clearTimeout(cursorExpiry.current);
      cursorExpiry.current = window.setTimeout(() => setCursorPoint(null), GAZE_CURSOR_HOLD_MS);
    }
    const candidates = next ? reachableButtons(paused) : [];
    const targetState = selector.current!.update(next, candidates.map(item => item.target), now, innerWidth, innerHeight, mayResume);
    let button = candidates.find(item => item.target.id === targetState.targetId)?.button ?? null;
    if (button) {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      if (!hit || !button.contains(hit) || getComputedStyle(button).visibility !== 'visible') button = null;
    }
    const state = dwell.current!.update(next, button?.dataset.gazeId ?? null, now, dwellMs, mayResume);
    if (!next && state.activeId === active.current?.dataset.gazeId) button = active.current;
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
    const frameAge = now - lastAutomaticFrame.current.receivedAt;
    const timeout = next ? window.setTimeout(() => {
      dwell.current?.update(null, null, performance.now(), dwellMs, mayResume);
      setPoint(null);
      setStability(null);
    }, Math.max(0, GAZE_MAX_AGE_MS - frameAge)) : undefined;
    const progressExpiry = active.current ? window.setTimeout(() => {
      dwell.current?.update(null, null, performance.now(), dwellMs);
      selector.current?.reset();
      clearProgress();
    }, Math.max(0, (mayResume ? GAZE_DWELL_GRACE_MS : GAZE_MAX_AGE_MS) - frameAge)) : undefined;
    return () => { window.clearTimeout(timeout); window.clearTimeout(progressExpiry); };
  }, [sample, profile, dwellMs, paused, options.algorithm, options.sensitivity, options.preset, allowBriefGap, clearProgress]);
  return { point, cursorPoint, stability, observedAt, disarmSelection };
}
