import test from 'node:test';
import assert from 'node:assert/strict';
import { CALIBRATION_VERSION } from '../electron/calibrationSchema';
import { GazeEstimator } from '../src/gaze/estimator';
import type { CalibrationProfile, GazeSample, GazePoint } from '../src/gaze/types';

const profile: CalibrationProfile = {
  version: CALIBRATION_VERSION, cameraId: 'synthetic', screenWidth: 1280, screenHeight: 720,
  createdAt: 1, coefficientsX: [1, 0, 0, 0, 0], coefficientsY: [0, 1, 0, 0, 0],
  baselineHeadX: 0, baselineHeadY: 0, validationError: 0.02,
};

function sample(x: number, y: number, timestampMs: number): GazeSample {
  return { x, y, headX: 0, headY: 0, openness: 0.2, confidence: 0.95, blink: false, timestampMs };
}

function run(preset: 'stable' | 'balanced' | 'fast', algorithm: 'adaptive' | 'standard', targetX = 0.78) {
  const estimator = new GazeEstimator({ algorithm, sensitivity: 1, preset });
  const stationary: GazePoint[] = [];
  let fixatedFrames = 0;
  let arrivalMs: number | null = null;
  let stepTime = 0;
  let time = 0;
  for (let frame = 0; frame < 180; frame += 1) {
    time += [17, 33, 50, 25, 40][frame % 5];
    const step = frame >= 100;
    const noiseX = 0.014 * Math.sin(frame * 2.7) + 0.006 * Math.sin(frame * 0.61);
    const noiseY = 0.013 * Math.cos(frame * 2.1);
    const spike = frame === 36 || frame === 72 ? 0.27 : 0;
    const point = estimator.update(sample((step ? targetX : 0.4) + noiseX + spike, 0.45 + noiseY, time), profile, time);
    if (point && frame >= 15 && frame < 100) {
      stationary.push(point);
      if (point.fixated) fixatedFrames += 1;
    }
    if (point && step && arrivalMs === null && point.x >= targetX - 0.04) arrivalMs = time;
    if (frame === 99) stepTime = time;
  }
  const rmsPx = Math.sqrt(stationary.reduce((sum, p) => sum + ((p.x - 0.4) * 1280) ** 2 + ((p.y - 0.45) * 720) ** 2, 0) / stationary.length);
  return { rmsPx, arrivalMs: arrivalMs === null ? Infinity : arrivalMs - stepTime, fixationRate: fixatedFrames / stationary.length };
}

test('adaptive presets reduce pixel jitter with bounded true-step arrival at variable frame timing', () => {
  const standard = run('balanced', 'standard');
  const stable = run('stable', 'adaptive');
  const balanced = run('balanced', 'adaptive');
  const fast = run('fast', 'adaptive');
  console.info('synthetic RMS px / step arrival ms / fixation rate', { standard, stable, balanced, fast });
  assert.ok(stable.rmsPx < standard.rmsPx * 0.7, JSON.stringify({ standard, stable }));
  assert.ok(balanced.rmsPx < standard.rmsPx * 0.8, JSON.stringify({ standard, balanced }));
  assert.ok(fast.rmsPx < standard.rmsPx, JSON.stringify({ standard, fast }));
  for (const result of [stable, balanced, fast]) assert.ok(result.arrivalMs <= 180, JSON.stringify(result));
  assert.ok(stable.rmsPx <= fast.rmsPx);
  assert.ok(balanced.fixationRate > 0.7, JSON.stringify(balanced));
  const shortStable = run('stable', 'adaptive', 0.52);
  const shortBalanced = run('balanced', 'adaptive', 0.52);
  const shortFast = run('fast', 'adaptive', 0.52);
  console.info('short synthetic move arrival ms:', [shortStable.arrivalMs, shortBalanced.arrivalMs, shortFast.arrivalMs]);
  assert.ok(shortFast.arrivalMs <= shortStable.arrivalMs && shortStable.arrivalMs <= 250);
});

test('a duplicate frame cannot reinitialize a settled fixation or turn an isolated jump into a confirmed move', () => {
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  for (const t of [0, 35, 70, 105]) estimator.update(sample(0.4, 0.5, t), profile, t);
  assert.equal(estimator.update(sample(0.4, 0.5, 105), profile, 120)?.fixated, true);
  assert.equal(estimator.update(sample(0.85, 0.5, 140), profile, 140), null);
  assert.equal(estimator.update(sample(0.85, 0.5, 140), profile, 155), null);
  assert.equal(estimator.update(sample(0.4, 0.5, 130), profile, 155), null);
});

test('a camera spike clears output, while a confirmed saccade reacquires without stale dwell', () => {
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  for (let t = 0; t < 200; t += 33) estimator.update(sample(0.3, 0.5, t), profile, t);
  assert.equal(estimator.update(sample(0.8, 0.5, 231), profile, 231), null);
  const reacquired = estimator.update(sample(0.8, 0.5, 264), profile, 264);
  assert.ok(reacquired && reacquired.x > 0.75);
  assert.equal(reacquired.fixated, false);
  assert.equal(estimator.update({ ...sample(0.8, 0.5, 297), blink: true }, profile, 297), null);
  assert.equal(estimator.update(sample(0.8, 0.5, 330), profile, 600), null);
  assert.equal(estimator.getStability(), null);
});

test('adaptive head correction does not subtract an already calibrated head feature', () => {
  const fitted: CalibrationProfile = { ...profile, coefficientsX: [1, 0, 0.4, 0, 0] };
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  const point = estimator.update({ ...sample(0.5, 0.5, 100), headX: 0.05 }, fitted, 100);
  assert.ok(point);
  assert.ok(Math.abs(point.x - 0.52) < 1e-9);
});

test('inference latency does not reset a fixation on every fresh frame', () => {
  const estimator = new GazeEstimator({ algorithm: 'adaptive', sensitivity: 1 });
  const results = [100, 215, 330, 445].map((time) => estimator.update(sample(0.4, 0.5, time), profile, time + 110));
  assert.equal(results.at(-1)?.fixated, true);
  assert.equal(estimator.update(sample(0.4, 0.5, 560), profile, 770), null);
});
