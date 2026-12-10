/// <reference lib="webworker" />

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { TrackingFrame, WorkerMessage } from './types';

let detector: FaceLandmarker | null = null;
let lastFrameAt = 0;
let fps = 0;
const brightnessCanvas = new OffscreenCanvas(40, 24);
const brightnessContext = brightnessCanvas.getContext('2d', { willReadFrequently: true });

function send(message: WorkerMessage): void {
  self.postMessage(message);
}

function frameBrightness(bitmap: ImageBitmap): number {
  if (!brightnessContext) return 0;
  brightnessContext.drawImage(bitmap, 0, 0, 40, 24);
  const pixels = brightnessContext.getImageData(0, 0, 40, 24).data;
  let total = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    total += (pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722) / 255;
  }
  return total / (pixels.length / 4);
}

self.onmessage = async (event: MessageEvent<
  | { type: 'init'; wasmUrl: string; modelUrl: string }
  | { type: 'frame'; bitmap: ImageBitmap; timestamp: number; generation: number }
  | { type: 'dispose' }
>) => {
  const data = event.data;
  if (data.type === 'dispose') {
    detector?.close();
    detector = null;
    self.close();
    return;
  }
  if (data.type === 'init') {
    try {
      const fileset = await FilesetResolver.forVisionTasks(data.wasmUrl, true);
      detector = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: data.modelUrl, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 2,
      });
      send({ type: 'ready' });
    } catch (error) {
      send({ type: 'error', message: error instanceof Error ? error.message : 'Не удалось загрузить модель распознавания.' });
    }
    return;
  }
  try {
    if (!detector) throw new Error('Модель распознавания не загружена.');
    const brightness = frameBrightness(data.bitmap);
    const result = detector.detectForVideo(data.bitmap, data.timestamp);
    if (lastFrameAt > 0 && data.timestamp > lastFrameAt) {
      const instantaneousFps = 1000 / (data.timestamp - lastFrameAt);
      fps = fps === 0 ? instantaneousFps : fps * 0.75 + instantaneousFps * 0.25;
    }
    lastFrameAt = data.timestamp;
    const landmarks = result.faceLandmarks.map((face) => face.map(({ x, y, z }) => ({ x, y, z })));
    const frame: TrackingFrame = {
      landmarks,
      faceCount: landmarks.length,
      brightness,
      imageAspectRatio: data.bitmap.width / data.bitmap.height,
      fps,
      timestamp: data.timestamp,
    };
    send({ type: 'frame', frame, generation: data.generation });
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : 'Ошибка обработки кадра.', generation: data.generation });
  } finally {
    data.bitmap.close();
  }
};
