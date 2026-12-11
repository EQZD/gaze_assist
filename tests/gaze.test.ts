import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALIBRATION_VERSION, CalibrationSession, DwellSelector, GazeEstimator, calibrationNeedsRepeat, calibrationPoseChanged, extractGazeSample,
  predictGaze, validateCalibrationProfile,
} from '../src/gaze/index';
import type { CalibrationProfile, GazePoint, GazeSample, Landmark, ScreenPoint } from '../src/gaze/index';

function sample(target: ScreenPoint, timestampMs: number): GazeSample {
  return {
    x: 0.5 + (target.x - 0.5) * 0.18,
    y: 0.5 + (target.y - 0.5) * 0.15,
    headX: 0.03,
    headY: -0.02,
    faceCenterX: 0.5,
    faceCenterY: 0.5,
    faceScale: 0.8,
    openness: 0.18,
    confidence: 0.92,
    blink: false,
    timestampMs,
  };
}

function acquireTarget(
  session: CalibrationSession,
  target: ScreenPoint,
  startMs: number,
  readSample: (point: ScreenPoint, timestampMs: number) => GazeSample | null = sample,
): number {
  const initial = session.getState();
  for (let frame = 0; frame < 80; frame += 1) {
    const timestampMs = startMs + frame * 33;
    session.add(readSample(target, timestampMs), timestampMs);
    const current = session.getState();
    if (current.phase !== initial.phase || current.targetIndex !== initial.targetIndex) return timestampMs + 33;
  }
  throw new Error('Target did not advance');
}

function eyeLandmarks(target: ScreenPoint, lidShift = 0): Landmark[] {
  const landmarks: Landmark[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (index: number, x: number, y: number) => { landmarks[index] = { x, y }; };
  set(234, 0.2, 0.5); set(454, 0.8, 0.5); set(10, 0.5, 0.15); set(152, 0.5, 0.9); set(1, 0.5, 0.52);
  for (const [left, right, upper, lower, iris, center] of [
    [33, 133, 159, 145, 468, 0.375], [362, 263, 386, 374, 473, 0.625],
  ]) {
    const vertical = target.y - 0.5;
    const lidCenter = 0.4 + 0.003 * vertical + lidShift;
    set(left, center - 0.055, 0.4);
    set(right, center + 0.055, 0.4);
    set(upper, center, lidCenter - 0.015);
    set(lower, center, lidCenter + 0.015);
    for (let i = iris; i < iris + 5; i += 1) {
      set(i, center + 0.027 * (target.x - 0.5), 0.4 + 0.016 * vertical);
    }
  }
  return landmarks;
}

test('a change in eyelid position during validation does not shift a correct fixation', () => {
  const session = new CalibrationSession('camera-1', 1920, 1080);
  let time = 0;
  for (let i = 0; i < 7; i += 1) {
    const { target, phase } = session.getState();
    assert.ok(target);
    const lidShift = phase === 'validating' ? 0.004 : 0;
    time = acquireTarget(session, target, time, (point, stamp) =>
      extractGazeSample(eyeLandmarks(point, lidShift), stamp, 0.5));
  }
  assert.equal(session.getState().phase, 'complete', session.getState().message);
});

test('five point calibration validates on independent targets and restores from JSON', () => {
  const session = new CalibrationSession('camera-1', 1920, 1080);
  let time = 1000;
  while (session.getState().phase === 'calibrating' || session.getState().phase === 'validating') {
    const state = session.getState();
    assert.ok(state.target);
    time = acquireTarget(session, state.target, time);
  }
  const result = session.getState();
  assert.equal(result.phase, 'complete', result.message);
  assert.ok(result.profile);
  assert.ok(result.profile.validationError < 0.05);
  const restored = validateCalibrationProfile(JSON.parse(JSON.stringify(result.profile)));
  assert.deepEqual(restored, result.profile);
  const incompatible = validateCalibrationProfile({ ...result.profile, version: 1 });
  assert.ok(incompatible, 'old settings must still load');
  assert.equal(calibrationNeedsRepeat(incompatible, 'camera-1', 1920, 1080), true);
  const previous = validateCalibrationProfile({ ...result.profile, version: 2 });
  assert.ok(previous, 'the 0.3.0 profile must still load');
  assert.equal(calibrationNeedsRepeat(previous, 'camera-1', 1920, 1080), true);
  assert.equal(validateCalibrationProfile({ ...result.profile, unexpected: 'data' }), null);
  assert.equal(validateCalibrationProfile({ ...result.profile, coefficientsX: [1, 2, Number.NaN, 4, 5] }), null);
  const original = { ...result.profile, coefficientsX: [...result.profile.coefficientsX] as CalibrationProfile['coefficientsX'] };
  const detached = validateCalibrationProfile(original)!;
  original.coefficientsX[0] = 42;
  assert.notEqual(detached.coefficientsX[0], 42);
  assert.equal(calibrationNeedsRepeat(restored!, 'camera-2', 1920, 1080), true);
  assert.equal(calibrationNeedsRepeat(restored!, 'camera-1', 1280, 720), true);
  assert.equal(calibrationNeedsRepeat(restored!, 'camera-1', 1920, 1080), false);
  assert.equal(calibrationPoseChanged(restored!, sample({ x: 0.5, y: 0.5 }, time)), false);
  assert.equal(calibrationPoseChanged(restored!, { ...sample({ x: 0.5, y: 0.5 }, time), headX: 0.3 }), true);
  assert.equal(calibrationPoseChanged(restored!, { ...sample({ x: 0.5, y: 0.5 }, time), faceCenterX: 0.66 }), true);
  assert.equal(calibrationPoseChanged(restored!, { ...sample({ x: 0.5, y: 0.5 }, time), faceScale: 1.1 }), true);
  assert.equal(validateCalibrationProfile({ ...result.profile, baselineFaceCenterX: undefined }), null);
  const { baselineFaceCenterX, baselineFaceCenterY, baselineFaceScale, ...legacyProfile } = result.profile;
  assert.ok(validateCalibrationProfile(legacyProfile));
  const prediction = predictGaze(sample({ x: 0.68, y: 0.41 }, time), restored!);
  assert.ok(Math.abs(prediction.x - 0.68) < 0.09);
  assert.ok(Math.abs(prediction.y - 0.41) < 0.09);
});

test('nine point calibration exposes target count and validates the fitted profile', () => {
  const session = new CalibrationSession('camera-1', 1920, 1080, { pattern: 'nine' });
  let time = 0;
  assert.equal(session.getState().targetCount, 9);
  while (session.getState().target) {
    const { target } = session.getState();
    time = acquireTarget(session, target!, time);
  }
  assert.equal(session.getState().phase, 'complete', session.getState().message);
  assert.equal(session.getState().targetCount, 2);
  assert.ok(session.getState().profile);
});

test('quick correction requires a matching profile and retains it when holdout fails', () => {
  const original = new CalibrationSession('camera-1', 1280, 720);
  let time = 0;
  while (original.getState().target) time = acquireTarget(original, original.getState().target!, time);
  const profile = original.getState().profile!;
  assert.equal(new CalibrationSession('other-camera', 1280, 720, { pattern: 'quick', previous: profile }).getState().phase, 'failed');
  const quick = new CalibrationSession('camera-1', 1280, 720, { pattern: 'quick', previous: profile });
  assert.equal(quick.getState().targetCount, 1);
  time = acquireTarget(quick, quick.getState().target!, time, (target, stamp) => ({ ...sample(target, stamp), x: sample(target, stamp).x + 0.01 }));
  while (quick.getState().target) {
    time = acquireTarget(quick, quick.getState().target!, time, (target, stamp) => ({ ...sample(target, stamp), x: sample(target, stamp).x + 0.01 }));
  }
  assert.equal(quick.getState().phase, 'complete', quick.getState().message);
  assert.ok(quick.getState().profile);
  assert.notEqual(quick.getState().profile!.coefficientsX[4], profile.coefficientsX[4]);
  assert.equal(profile.validationError, original.getState().profile!.validationError);
  const failed = new CalibrationSession('camera-1', 1280, 720, { pattern: 'quick', previous: profile });
  time = acquireTarget(failed, failed.getState().target!, time);
  while (failed.getState().target) {
    const target = failed.getState().target!;
    time = acquireTarget(failed, { x: target.x + 0.2, y: target.y }, time);
  }
  assert.equal(failed.getState().phase, 'failed');
  assert.equal(failed.getState().profile, null);
});

test('a single inaccurate validation target prevents activation of the communication board', () => {
  const session = new CalibrationSession('camera-1', 1280, 720);
  let time = 0;
  while (session.getState().target) {
    const { phase, target, targetIndex } = session.getState();
    const fixation = { ...target! };
    if (phase === 'validating' && targetIndex === 0) fixation.x += 0.14;
    time = acquireTarget(session, fixation, time);
  }
  assert.equal(session.getState().phase, 'failed');
  assert.equal(session.getState().profile, null);
  assert.match(session.getState().message, /пкс по горизонтали/u);
});

test('a missed validation fixation repeats that point and can recover without refitting', () => {
  const session = new CalibrationSession('camera-1', 1280, 720);
  let time = 0;
  while (session.getState().phase === 'calibrating') {
    time = acquireTarget(session, session.getState().target!, time);
  }
  const target = session.getState().target!;
  const missed = { x: target.x + 0.18, y: target.y };
  for (let frame = 0; frame < 50; frame += 1) {
    session.add(sample(missed, time), time);
    time += 33;
    if (session.getState().message.startsWith('Повторяем')) break;
  }
  assert.match(session.getState().message, /Повторяем/u);
  assert.deepEqual(session.getState().target, target);
  assert.equal(session.getState().progress, 0);
  assert.equal(session.getState().profile, null);
  time = acquireTarget(session, target, time);
  acquireTarget(session, session.getState().target!, time);
  assert.equal(session.getState().phase, 'complete');
});

test('calibration skips a brief blink, resets on face loss, and rejects directionless samples', () => {
  const session = new CalibrationSession('camera-1', 1280, 720);
  const target = session.getState().target!;
  let time = 0;
  for (let i = 0; i < 22; i += 1) {
    time += 33;
    session.add(sample(target, time), time);
  }
  const acquired = session.getState().progress;
  assert.ok(acquired > 0 && acquired < 1);
  session.add({ ...sample(target, time + 33), blink: true }, time + 33);
  assert.equal(session.getState().progress, acquired);
  session.add(null, time + 66);
  assert.equal(session.getState().progress, 0);
  time += 1200;
  while (session.getState().phase === 'calibrating') {
    time = acquireTarget(session, { x: 0.5, y: 0.5 }, time);
  }
  assert.equal(session.getState().phase, 'failed');
});

test('calibration retakes a bad fitted target and tolerates isolated iris outliers', () => {
  const session = new CalibrationSession('camera', 1366, 768);
  let time = 0;
  const wrongCenter = { x: 0.7, y: 0.5 };
  time = acquireTarget(session, wrongCenter, time);
  for (let index = 1; index < 5; index++) {
    time = acquireTarget(session, session.getState().target!, time, (target, stamp) => {
      const measured = sample(target, stamp);
      return stamp % 10 === 0 ? { ...measured, x: measured.x + 0.06 } : measured;
    });
  }
  assert.equal(session.getState().targetIndex, 0);
  assert.match(session.getState().message, /Повторяем/u);
  while (session.getState().target) time = acquireTarget(session, session.getState().target!, time);
  assert.equal(session.getState().phase, 'complete', session.getState().message);
});

test('calibration requires fresh consecutive frames and ignores malformed timestamps', () => {
  const session = new CalibrationSession('camera', 1280, 720);
  const target = session.getState().target!;
  session.add(sample(target, 0), 0);
  session.add(sample(target, 100), 100);
  session.add(sample(target, 1000), 1000);
  assert.equal(session.getState().progress, 0);
  session.add({ ...sample(target, 1100), timestampMs: Number.NaN }, 1100);
  assert.equal(session.getState().progress, 0);
  session.add(sample(target, 1200), 1200);
  assert.equal(session.getState().progress, 0);
  assert.equal(session.getState().targetIndex, 0);
});

test('estimator rejects stale/blink/large pose shifts and smooths valid motion', () => {
  const profile: CalibrationProfile = {
    version: CALIBRATION_VERSION, cameraId: 'camera', screenWidth: 1280, screenHeight: 720, createdAt: 1,
    coefficientsX: [5, 0, 0, 0, -2], coefficientsY: [0, 6, 0, 0, -2.5],
    baselineHeadX: 0.03, baselineHeadY: -0.02, validationError: 0.05,
  };
  const estimator = new GazeEstimator();
  assert.equal(estimator.update(sample({ x: 0.5, y: 0.5 }, 75), { ...profile, version: 1 }, 75), null);
  assert.equal(estimator.update(sample({ x: 0.5, y: 0.5 }, 100), profile, 400), null);
  const first = estimator.update(sample({ x: 0.5, y: 0.5 }, 500), profile, 500);
  assert.ok(first);
  const next = estimator.update(sample({ x: 0.75, y: 0.5 }, 533), profile, 533);
  assert.ok(next);
  assert.ok(next.x > first.x && next.x < predictGaze(sample({ x: 0.75, y: 0.5 }, 533), profile).x);
  assert.equal(estimator.update({ ...sample({ x: 0.75, y: 0.5 }, 566), blink: true }, profile, 566), null);
  assert.equal(estimator.update({ ...sample({ x: 0.75, y: 0.5 }, 599), headX: 0.4 }, profile, 599), null);
});

test('adaptive tracking measures stability, compensates small head shifts, and rejects jumps', () => {
  const profile: CalibrationProfile = {
    version: CALIBRATION_VERSION, cameraId: 'camera', screenWidth: 1280, screenHeight: 720, createdAt: 1,
    coefficientsX: [5, 0, 0, 0, -2], coefficientsY: [0, 6, 0, 0, -2.5],
    baselineHeadX: 0.03, baselineHeadY: -0.02, validationError: 0.02,
  };
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  const first = estimator.update(sample({ x: 0.5, y: 0.5 }, 100), profile, 100)!;
  assert.ok(first);
  assert.equal(estimator.getStability(), null);
  const shifted = estimator.update({ ...sample({ x: 0.5, y: 0.5 }, 133), headX: 0.08 }, profile, 133)!;
  assert.ok(shifted.x < first.x);
  assert.ok(estimator.getStability()! > 0 && estimator.getStability()! <= 1);
  assert.equal(estimator.update(sample({ x: 0.95, y: 0.95 }, 166), profile, 166), null);
  assert.equal(estimator.getStability(), null);
  assert.equal(estimator.update({ ...sample({ x: 0.5, y: 0.5 }, 199), blink: true }, profile, 199), null);
  assert.equal(estimator.update(sample({ x: 0.5, y: 0.5 }, 232), profile, 500), null);
});

test('adaptive jump clears a pending dwell instead of activating the new target', () => {
  const profile: CalibrationProfile = {
    version: CALIBRATION_VERSION, cameraId: 'camera', screenWidth: 1280, screenHeight: 720, createdAt: 1,
    coefficientsX: [5, 0, 0, 0, -2], coefficientsY: [0, 6, 0, 0, -2.5],
    baselineHeadX: 0.03, baselineHeadY: -0.02, validationError: 0.02,
  };
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  const dwell = new DwellSelector();
  for (let time = 0; time <= 400; time += 100) {
    const point = estimator.update(sample({ x: 0.2, y: 0.5 }, time), profile, time);
    assert.equal(dwell.update(point, 'left', time, 500).selectedId, null);
  }
  const jump = estimator.update(sample({ x: 0.8, y: 0.5 }, 500), profile, 500);
  assert.equal(jump, null);
  assert.equal(dwell.update(jump, 'right', 500, 500).selectedId, null);
  assert.equal(dwell.update(estimator.update(sample({ x: 0.8, y: 0.5 }, 600), profile, 600), 'right', 600, 500).progress, 0);
});

test('dwell selects once, requires gaze departure, resets on loss and disarms after navigation', () => {
  const dwell = new DwellSelector();
  const point = (x: number, time: number): GazePoint => ({ x, y: 0.5, confidence: 0.9, timestampMs: time });
  assert.equal(dwell.update(point(0.2, 0), 'a', 0, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.2, 0), 'a', 100, 1500).selectedId, null);
  for (let time = 100; time < 1500; time += 100) dwell.update(point(0.2, time), 'a', time, 1500);
  assert.equal(dwell.update(point(0.2, 1500), 'a', 1500, 1500).selectedId, 'a');
  assert.equal(dwell.update(point(0.2, 1500), 'a', 1500, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.2, 2100), 'a', 2100, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.2, 2200), null, 2200, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.3, 2300), 'b', 2300, 1500).activeId, 'b');
  dwell.disarm();
  assert.equal(dwell.update(point(0.3, 4000), 'b', 4000, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.5, 4033), 'b', 4033, 1500).selectedId, null);
  assert.equal(dwell.update(point(0.5, 4066), 'b', 4066, 1500).progress, 0);
  let selections = 0;
  for (let time = 4166; time <= 5600; time += 100) {
    if (dwell.update(point(0.5, time), 'b', time, 1500).selectedId === 'b') selections += 1;
  }
  assert.equal(selections, 1);
});

test('dwell ignores invalid coordinates and restarts after a frame gap', () => {
  const dwell = new DwellSelector();
  const point = (time: number): GazePoint => ({ x: 0.3, y: 0.5, confidence: 0.9, timestampMs: time });
  dwell.update(point(0), 'phrase', 0, 500);
  assert.equal(dwell.update({ ...point(100), timestampMs: Number.NaN }, 'phrase', 100, 500).selectedId, null);
  assert.equal(dwell.update(point(400), 'phrase', 400, 500).progress, 0);
  assert.equal(dwell.update(point(600), 'phrase', 600, 500).progress, 0);
});

test('landmark extraction reports eye motion and blink from iris geometry', () => {
  const landmarks: Landmark[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (index: number, x: number, y: number) => { landmarks[index] = { x, y }; };
  set(234, 0.2, 0.5); set(454, 0.8, 0.5); set(10, 0.5, 0.15); set(152, 0.5, 0.9); set(1, 0.5, 0.52);
  set(33, 0.32, 0.4); set(133, 0.43, 0.4); set(159, 0.375, 0.385); set(145, 0.375, 0.415);
  set(362, 0.57, 0.4); set(263, 0.68, 0.4); set(386, 0.625, 0.385); set(374, 0.625, 0.415);
  for (const index of [468, 469, 470, 471, 472]) set(index, 0.375, 0.4);
  for (const index of [473, 474, 475, 476, 477]) set(index, 0.625, 0.4);
  const centered = extractGazeSample(landmarks, 100, 0.5);
  assert.ok(centered);
  assert.equal(centered.blink, false);
  assert.ok(centered.confidence > 0.8);
  for (const index of [468, 469, 470, 471, 472]) set(index, 0.4, 0.4);
  for (const index of [473, 474, 475, 476, 477]) set(index, 0.65, 0.4);
  const shifted = extractGazeSample(landmarks, 133, 0.5);
  assert.ok(shifted && shifted.x > centered.x);
  set(145, 0.375, 0.391);
  assert.equal(extractGazeSample(landmarks, 166, 0.5)?.blink, true);
  assert.equal(extractGazeSample(landmarks, 199, 0.01)?.confidence, 0);
});

test('iris coordinates are stable under camera roll in a widescreen frame', () => {
  const frame = eyeLandmarks({ x: 0.76, y: 0.19 });
  const upright = extractGazeSample(frame, 100, 0.5);
  const angle = 0.25;
  const aspect = 16 / 9;
  const tilted = frame.map(({ x, y }) => ({
    x: 0.5 + (x - 0.5) * Math.cos(angle) - (y - 0.5) * Math.sin(angle),
    y: 0.5 + ((x - 0.5) * Math.sin(angle) + (y - 0.5) * Math.cos(angle)) * aspect,
  }));
  const projected = extractGazeSample(tilted, 100, 0.5, aspect);
  assert.ok(upright && projected);
  assert.ok(Math.abs(upright.x - projected.x) < 1e-6);
  assert.ok(Math.abs(upright.y - projected.y) < 1e-6);
  assert.ok(Math.abs(upright.openness - projected.openness) < 1e-6);
});
