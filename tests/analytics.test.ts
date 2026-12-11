import assert from 'node:assert/strict';
import test from 'node:test';
import {
  comparableRuns, formatAnalyticsCsv, median, summarizeAnalyticsRun, summarizeFixation, validateAnalyticsRun,
  type AnalyticsRun,
} from '../electron/analyticsData';

function run(algorithm: 'standard' | 'adaptive' = 'standard'): AnalyticsRun {
  return {
    id: `run-${algorithm}`, pairId: 'pair-1', algorithm, startedAtMs: 1000, endedAtMs: 9000,
    viewport: { width: 1280, height: 720 },
    configuration: { dwellMs: 1200, sensitivity: 1, calibrationError: 0.03,
      calibrationTimestamp: 123, deviceId: 'camera,"A"' },
    targetSequence: [5, 1, 8, 0, 7, 3, 2, 4],
    attempts: [5, 1, 8, 0, 7, 3, 2, 4].map((targetIndex, index) => ({
      targetIndex, startedAtMs: 1000 + index * 1000,
      acquiredAtMs: index === 2 ? null : 1100 + index * 1000,
      elapsedMs: index === 2 ? null : 100,
      errors: index === 1 ? 2 : 0, missed: index === 2,
    })),
    readings: [
      { timestampMs: 1001, fps: 20, valid: true, stability: 0.8 },
      { timestampMs: 1010, fps: 30, valid: false, stability: null },
      { timestampMs: 1020, fps: 40, valid: true, stability: 0.6 },
    ],
  };
}

test('computes only measured acquisition, error, and tracking values', () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2, 4]), 2.5);
  assert.deepEqual(summarizeAnalyticsRun(run()), {
    completed: 7, total: 8, errors: 2, misses: 1, successPercent: 87.5, meanAcquireMs: 100, medianAcquireMs: 100,
    meanFps: 30, validFramePercent: 2 / 3 * 100, meanStability: 0.7,
    meanJitterPx: null, meanTargetErrorPx: null, meanFixationMs: null,
  });
  const empty = run();
  empty.readings = [];
  assert.equal(summarizeAnalyticsRun(empty).meanFps, null);
  assert.equal(summarizeAnalyticsRun(empty).validFramePercent, null);
});

test('fixation metrics distinguish jitter around a consistent offset from distance to the center', () => {
  const results = summarizeFixation([{ x: 10, y: -3 }, { x: 10, y: 0 }, { x: 10, y: 3 }]);
  assert.equal(results.jitterPx, Math.sqrt(6));
  assert.ok(results.meanErrorPx! > 10);
  assert.deepEqual(summarizeFixation([{ x: 10, y: 0 }]), { jitterPx: null, meanErrorPx: null });
  const trial = run();
  trial.attempts[0].measurements = { ...results, fixationMs: 50 };
  assert.equal(validateAnalyticsRun(trial), trial);
  assert.equal(summarizeAnalyticsRun(trial).meanJitterPx, results.jitterPx);
  assert.equal(summarizeAnalyticsRun(trial).meanFixationMs, 50);
  assert.match(formatAnalyticsCsv([trial]), /"target_jitter_css_px"/u);
  trial.attempts[0].measurements.jitterPx = -1;
  assert.equal(validateAnalyticsRun(trial), null);
});

test('only opposite algorithms with identical trial conditions are comparable', () => {
  const baseline = run('standard');
  const adaptive = run('adaptive');
  assert.equal(comparableRuns(baseline, adaptive), true);
  assert.equal(comparableRuns(baseline, run('standard')), false);
  adaptive.targetSequence = [...adaptive.targetSequence].reverse();
  assert.equal(comparableRuns(baseline, adaptive), false);
  adaptive.targetSequence = [...baseline.targetSequence];
  adaptive.configuration = { ...adaptive.configuration, sensitivity: 1.2 };
  assert.equal(comparableRuns(baseline, adaptive), false);
});

test('validates trial shape and escapes CSV fields', () => {
  const baseline = run();
  assert.equal(validateAnalyticsRun(baseline), baseline);
  const csv = formatAnalyticsCsv([baseline]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(csv.trim().split('\r\n').length, 9);
  assert.match(csv, /"camera,""A"""/);
  assert.match(csv, /"median_acquire_ms"/);
  assert.equal(validateAnalyticsRun({ ...baseline, targetSequence: Array(8).fill(1) }), null);
  assert.equal(validateAnalyticsRun({ ...baseline, attempts: [{ ...baseline.attempts[0], elapsedMs: -1 }, ...baseline.attempts.slice(1)] }), null);
  assert.equal(formatAnalyticsCsv([{ ...baseline, readings: [{ timestampMs: 0, fps: Infinity, valid: true, stability: 1 }] }]).trim().split('\r\n').length, 1);
});
