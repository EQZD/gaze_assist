export type AnalyticsAlgorithm = 'standard' | 'adaptive';

export interface AnalyticsReading {
  timestampMs: number;
  fps: number;
  valid: boolean;
  stability: number | null;
}

export interface AnalyticsConfiguration {
  dwellMs: number;
  sensitivity: number;
  calibrationError: number | null;
  calibrationTimestamp: number | null;
  deviceId: string | null;
}

export interface AnalyticsAttempt {
  targetIndex: number;
  startedAtMs: number;
  acquiredAtMs: number | null;
  elapsedMs: number | null;
  errors: number;
  missed: boolean;
}

export interface AnalyticsRun {
  id: string;
  pairId: string;
  algorithm: AnalyticsAlgorithm;
  startedAtMs: number;
  endedAtMs: number;
  viewport: { width: number; height: number };
  configuration: AnalyticsConfiguration;
  targetSequence: number[];
  attempts: AnalyticsAttempt[];
  readings: AnalyticsReading[];
}

export interface AnalyticsSummary {
  completed: number;
  total: number;
  errors: number;
  misses: number;
  successPercent: number;
  meanAcquireMs: number | null;
  medianAcquireMs: number | null;
  meanFps: number | null;
  validFramePercent: number | null;
  meanStability: number | null;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const integer = (value: unknown): value is number => finite(value) && Number.isInteger(value);
const nullableFinite = (value: unknown): value is number | null => value === null || finite(value);

/** Rejects corrupted or unbounded data before it enters storage or export. */
export function validateAnalyticsRun(value: unknown): AnalyticsRun | null {
  if (!value || typeof value !== 'object') return null;
  const run = value as AnalyticsRun;
  if (typeof run.id !== 'string' || run.id.length < 1 || run.id.length > 100 ||
    typeof run.pairId !== 'string' || run.pairId.length < 1 || run.pairId.length > 100 ||
    !['standard', 'adaptive'].includes(run.algorithm) ||
    !finite(run.startedAtMs) || !finite(run.endedAtMs) || run.endedAtMs < run.startedAtMs ||
    !run.viewport || !integer(run.viewport.width) || !integer(run.viewport.height) ||
    run.viewport.width < 320 || run.viewport.width > 10000 || run.viewport.height < 240 || run.viewport.height > 10000 ||
    !run.configuration || !finite(run.configuration.dwellMs) || run.configuration.dwellMs < 100 || run.configuration.dwellMs > 10000 ||
    !finite(run.configuration.sensitivity) || run.configuration.sensitivity < 0 || run.configuration.sensitivity > 10 ||
    !nullableFinite(run.configuration.calibrationError) || !nullableFinite(run.configuration.calibrationTimestamp) ||
    !(run.configuration.deviceId === null || typeof run.configuration.deviceId === 'string' && run.configuration.deviceId.length <= 200) ||
    !Array.isArray(run.targetSequence) || run.targetSequence.length !== 8 ||
    !run.targetSequence.every((n) => integer(n) && n >= 0 && n < 9) || new Set(run.targetSequence).size !== 8 ||
    !Array.isArray(run.attempts) || run.attempts.length !== 8 ||
    !Array.isArray(run.readings) || run.readings.length > 30000) return null;
  for (let i = 0; i < 8; i += 1) {
    const attempt = run.attempts[i];
    if (!attempt || attempt.targetIndex !== run.targetSequence[i] ||
      !finite(attempt.startedAtMs) || attempt.startedAtMs < run.startedAtMs || attempt.startedAtMs > run.endedAtMs ||
      !integer(attempt.errors) || attempt.errors < 0 || attempt.errors > 1000 ||
      typeof attempt.missed !== 'boolean' ||
      !(attempt.acquiredAtMs === null || finite(attempt.acquiredAtMs) && attempt.acquiredAtMs >= attempt.startedAtMs && attempt.acquiredAtMs <= run.endedAtMs) ||
      !(attempt.elapsedMs === null || finite(attempt.elapsedMs) && attempt.elapsedMs >= 0) ||
      (attempt.missed ? attempt.acquiredAtMs !== null || attempt.elapsedMs !== null :
        attempt.acquiredAtMs === null || attempt.elapsedMs === null || Math.abs(attempt.elapsedMs - (attempt.acquiredAtMs - attempt.startedAtMs)) > 2)) return null;
  }
  for (const reading of run.readings) {
    if (!reading || !finite(reading.timestampMs) || !finite(reading.fps) || reading.fps < 0 || reading.fps > 240 ||
      typeof reading.valid !== 'boolean' || !nullableFinite(reading.stability) ||
      reading.stability !== null && (reading.stability < 0 || reading.stability > 1)) return null;
  }
  return run;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function summarizeAnalyticsRun(run: AnalyticsRun): AnalyticsSummary {
  const complete = run.attempts.filter((attempt) => !attempt.missed);
  const valid = run.readings.filter((reading) => reading.valid);
  const stable = valid.filter((reading) => reading.stability !== null);
  const times = complete.map((attempt) => attempt.elapsedMs!);
  return {
    completed: complete.length,
    total: run.targetSequence.length,
    errors: run.attempts.reduce((sum, attempt) => sum + attempt.errors, 0),
    misses: run.attempts.filter((attempt) => attempt.missed).length,
    successPercent: complete.length / run.targetSequence.length * 100,
    meanAcquireMs: times.length ? times.reduce((sum, value) => sum + value, 0) / times.length : null,
    medianAcquireMs: median(times),
    meanFps: run.readings.length ? run.readings.reduce((sum, reading) => sum + reading.fps, 0) / run.readings.length : null,
    validFramePercent: run.readings.length ? valid.length / run.readings.length * 100 : null,
    meanStability: stable.length ? stable.reduce((sum, reading) => sum + reading.stability!, 0) / stable.length : null,
  };
}

/** Only paired trials under identical measured conditions are comparable. */
export function comparableRuns(a: AnalyticsRun, b: AnalyticsRun): boolean {
  return a.pairId === b.pairId && a.algorithm !== b.algorithm &&
    a.viewport.width === b.viewport.width && a.viewport.height === b.viewport.height &&
    JSON.stringify(a.targetSequence) === JSON.stringify(b.targetSequence) &&
    JSON.stringify(a.configuration) === JSON.stringify(b.configuration);
}

function csvCell(value: string | number | null): string {
  const text = typeof value === 'string' && /^\s*[=+\-@\t\r\n]/u.test(value) ? `'${value}` : value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function formatAnalyticsCsv(runs: readonly AnalyticsRun[]): string {
  const headers = ['id', 'pair_id', 'algorithm', 'started_at_ms', 'ended_at_ms', 'viewport_width', 'viewport_height',
    'dwell_ms', 'sensitivity', 'calibration_error', 'calibration_timestamp', 'device_id', 'target_sequence',
    'completed', 'total', 'success_percent', 'errors', 'misses', 'mean_acquire_ms', 'median_acquire_ms', 'mean_fps', 'valid_frame_percent', 'mean_stability',
    'frame_count', 'target_index', 'target_started_at_ms', 'target_acquired_at_ms', 'target_elapsed_ms', 'target_errors', 'target_missed'];
  const rows = [headers.map(csvCell).join(',')];
  for (const raw of runs) {
    const run = validateAnalyticsRun(raw);
    if (!run) continue;
    const summary = summarizeAnalyticsRun(run);
    const common: (string | number | null)[] = [run.id, run.pairId, run.algorithm, run.startedAtMs, run.endedAtMs,
      run.viewport.width, run.viewport.height, run.configuration.dwellMs, run.configuration.sensitivity,
      run.configuration.calibrationError, run.configuration.calibrationTimestamp, run.configuration.deviceId,
      run.targetSequence.join('|'), summary.completed, summary.total, summary.successPercent, summary.errors, summary.misses,
      summary.meanAcquireMs, summary.medianAcquireMs, summary.meanFps, summary.validFramePercent, summary.meanStability, run.readings.length];
    for (const attempt of run.attempts) {
      rows.push([...common, attempt.targetIndex, attempt.startedAtMs, attempt.acquiredAtMs, attempt.elapsedMs,
        attempt.errors, attempt.missed ? 1 : 0].map(csvCell).join(','));
    }
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
