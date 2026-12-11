import test from 'node:test';
import assert from 'node:assert/strict';
import { TargetSelector, type GazeTarget } from '../src/gaze/targets';
import { DwellSelector } from '../src/gaze/dwell';
import type { GazePoint } from '../src/gaze/types';

const left: GazeTarget = { id: 'left', left: 100, top: 100, right: 180, bottom: 160 };
const right: GazeTarget = { id: 'right', left: 200, top: 100, right: 280, bottom: 160 };
const point = (x: number, time: number, fixated = true): GazePoint => ({
  x: x / 400, y: 130 / 300, confidence: 0.9, timestampMs: time, fixated,
});

test('a narrow gap resolves only after remaining near the same target', () => {
  const selector = new TargetSelector();
  assert.equal(selector.update(point(187, 0), [left, right], 0, 400, 300).targetId, null);
  assert.equal(selector.update(point(187, 100), [left, right], 100, 400, 300).targetId, null);
  const resolved = selector.update(point(187, 220), [left, right], 220, 400, 300);
  assert.equal(resolved.targetId, 'left');
});

test('direct adjacent interior beats hysteresis and releases the old target immediately', () => {
  const selector = new TargetSelector();
  selector.update(point(170, 0), [left, right], 0, 400, 300);
  selector.update(point(175, 100), [left, right], 100, 400, 300);
  assert.equal(selector.update(point(178, 220), [left, right], 220, 400, 300).targetId, 'left');
  assert.equal(selector.update(point(205, 253), [left, right], 253, 400, 300).targetId, null);
  selector.update(point(205, 353), [left, right], 353, 400, 300);
  assert.equal(selector.update(point(205, 473), [left, right], 473, 400, 300).targetId, 'right');
});

test('hysteresis keeps a confirmed button through a small slip at the shared edge', () => {
  const neighbor = { ...right, left: 188 };
  const selector = new TargetSelector();
  for (const time of [0, 100, 200]) selector.update(point(175, time), [left, neighbor], time, 400, 300);
  assert.equal(selector.update(point(190, 230), [left, neighbor], 230, 400, 300).targetId, 'left');
  assert.equal(selector.update(point(210, 260), [left, neighbor], 260, 400, 300).targetId, null);
  selector.update(point(210, 360), [left, neighbor], 360, 400, 300);
  assert.equal(selector.update(point(210, 460), [left, neighbor], 460, 400, 300).targetId, 'right');
});

test('direct hits require 200 ms before dwell can begin', () => {
  const selector = new TargetSelector();
  const dwell = new DwellSelector();
  for (const time of [0, 100]) {
    const gaze = point(140, time);
    const target = selector.update(gaze, [left], time, 400, 300);
    assert.equal(dwell.update(gaze, target.targetId, time, 500).activeId, null);
  }
  const gaze = point(140, 220);
  const target = selector.update(gaze, [left], 220, 400, 300);
  assert.equal(dwell.update(gaze, target.targetId, 220, 500).progress, 0);
});

test('invalid frames and stale timestamps cannot confirm a candidate', () => {
  const selector = new TargetSelector();
  selector.update(point(187, 0), [left, right], 0, 400, 300);
  assert.equal(selector.update(point(187, 250, false), [left, right], 250, 400, 300).targetId, null);
  assert.equal(selector.update(point(187, 300), [left, right], 300, 400, 300).targetId, null);
  assert.equal(selector.update(null, [left, right], 310, 400, 300).targetId, null);
  assert.equal(selector.update(point(187, 400), [left, right], 700, 400, 300).targetId, null);
  assert.equal(selector.update(point(187, 800), [left, right], 800, 400, 300).targetId, null);
});

test('dwell requires sustained departure before same-target reactivation', () => {
  const dwell = new DwellSelector();
  assert.equal(dwell.update(point(140, 600), 'left', 600, 500).progress, 0);
  for (let time = 700; time < 1100; time += 100) dwell.update(point(140, time), 'left', time, 500);
  assert.equal(dwell.update(point(140, 1100), 'left', 1100, 500).selectedId, 'left');
  dwell.update(point(140, 1200), null, 1200, 500);
  assert.equal(dwell.update(point(140, 1300), 'left', 1300, 500).activeId, null);
  dwell.update(null, null, 1400, 500);
  assert.equal(dwell.update(point(140, 1500), 'left', 1500, 500).activeId, null);
  dwell.update(point(220, 1600), 'right', 1600, 500);
  dwell.update(point(220, 1700), 'right', 1700, 500);
  dwell.update(point(220, 1800), 'right', 1800, 500);
  dwell.update(point(220, 1900), 'right', 1900, 500);
  assert.equal(dwell.update(point(140, 2000), 'left', 2000, 500).activeId, 'left');
});

test('jitter within one button can change the diagnostic flag without interrupting dwell', () => {
  const selector = new TargetSelector();
  const dwell = new DwellSelector();
  let selected = 0;
  for (let time = 0; time <= 3300; time += 100) {
    const gaze = point(time % 200 === 0 ? 126 : 151, time, time % 200 === 0);
    const target = selector.update(gaze, [left, right], time, 400, 300);
    const result = dwell.update(gaze, target.targetId, time, 2000);
    if (result.selectedId === 'left') {
      assert.equal(time, 2200);
      selected++;
    }
  }
  assert.equal(selected, 1);
});

test('repeated blinks pause the same button without counting missing time', () => {
  const selector = new TargetSelector();
  const dwell = new DwellSelector();
  const update = (gaze: GazePoint | null, time: number) => {
    const { targetId } = selector.update(gaze, [left, right], time, 400, 300, true);
    return dwell.update(gaze, targetId, time, 500, true);
  };
  for (const time of [0, 100, 200, 300]) update(point(140, time), time);
  for (const time of [400, 500]) {
    assert.deepEqual(update(null, time), { activeId: 'left', progress: 0.2, selectedId: null });
  }
  assert.equal(update(point(140, 550), 550).progress, 0.2);
  assert.equal(update(point(140, 650), 650).progress, 0.4);
  assert.equal(update(null, 750).selectedId, null);
  assert.equal(update(point(140, 850), 850).progress, 0.4);
  for (const time of [950, 1050]) assert.equal(update(point(140, time), time).selectedId, null);
  assert.equal(update(point(140, 1150), 1150).selectedId, 'left');
  assert.equal(update(null, 1250).selectedId, null);
  assert.equal(update(point(140, 1350), 1350).activeId, null);
});

test('a different button or a prolonged interruption clears paused progress', () => {
  for (const destination of [220, 140]) {
    const selector = new TargetSelector();
    const dwell = new DwellSelector();
    const update = (gaze: GazePoint | null, time: number) => {
      const target = selector.update(gaze, [left, right], time, 400, 300, true);
      return dwell.update(gaze, target.targetId, time, 500, true);
    };
    for (const time of [0, 100, 200, 300, 400, 500, 600]) update(point(140, time), time);
    assert.equal(update(null, 700).progress, 0.8);
    const time = destination === 220 ? 850 : 1200;
    const resumed = update(point(destination, time), time);
    assert.equal(resumed.progress, 0);
    assert.equal(resumed.selectedId, null);
  }
});

test('navigation disarm permits a deliberate nearby move but ignores one-frame jitter', () => {
  const dwell = new DwellSelector();
  dwell.update(point(140, 0), 'left', 0, 500);
  dwell.disarm({ x: 140 / 400, y: 130 / 300 });
  assert.equal(dwell.update(point(158, 100), 'right', 100, 500).activeId, null);
  assert.equal(dwell.update(point(140, 133), 'left', 133, 500).activeId, null);
  assert.equal(dwell.update(point(158, 166), 'right', 166, 500).activeId, null);
  assert.equal(dwell.update(point(158, 266), 'right', 266, 500).activeId, null);
  assert.equal(dwell.update(point(158, 366), 'right', 366, 500).activeId, null);
  assert.equal(dwell.update(point(158, 466), 'right', 466, 500).activeId, 'right');
});
