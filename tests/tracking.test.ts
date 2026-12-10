import assert from 'node:assert/strict';
import test from 'node:test';
import { canReconnectCamera, describeCameraError } from '../src/tracking/useFaceTracking';

test('camera errors give a specific recovery clue', () => {
  assert.match(describeCameraError(new DOMException('', 'NotAllowedError')), /доступ/i);
  assert.match(describeCameraError(new DOMException('', 'NotFoundError')), /не найдена/i);
  assert.match(describeCameraError(new DOMException('', 'NotReadableError')), /занята/i);
  assert.match(describeCameraError(new DOMException('', 'OverconstrainedError')), /выбранная камера/i);
});

test('unknown camera failure still gives a message', () => {
  assert.equal(describeCameraError('unexpected'), 'Не удалось включить камеру.');
});

test('hotplug reconnects only a desired camera and respects explicit stop', () => {
  assert.equal(canReconnectCamera(true, false, false, false, 'camera-a', ['camera-b']), false);
  assert.equal(canReconnectCamera(true, false, false, false, 'camera-a', ['camera-a', 'camera-b']), true);
  assert.equal(canReconnectCamera(true, false, false, false, undefined, ['camera-b']), true);
  assert.equal(canReconnectCamera(false, false, false, false, 'camera-a', ['camera-a']), false);
  assert.equal(canReconnectCamera(true, true, false, false, 'camera-a', ['camera-a']), false);
  assert.equal(canReconnectCamera(true, false, true, false, 'camera-a', ['camera-a']), false);
  assert.equal(canReconnectCamera(true, false, false, true, 'camera-a', ['camera-a']), false);
});
