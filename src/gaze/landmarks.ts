import type { GazeSample, Landmark } from './types';

const RIGHT_EYE = { outer: 33, inner: 133, upper: 159, lower: 145, iris: [468, 469, 470, 471, 472] };
const LEFT_EYE = { outer: 263, inner: 362, upper: 386, lower: 374, iris: [473, 474, 475, 476, 477] };

function distance(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mean(points: Landmark[]): Landmark {
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

function eyeFeatures(landmarks: Landmark[], eye: typeof RIGHT_EYE, verticalScale: number) {
  const outer = landmarks[eye.outer];
  const inner = landmarks[eye.inner];
  const upper = landmarks[eye.upper];
  const lower = landmarks[eye.lower];
  const [left, right] = outer.x <= inner.x ? [outer, inner] : [inner, outer];
  const dx = right.x - left.x;
  const dy = (right.y - left.y) * verticalScale;
  const widthSquared = dx * dx + dy * dy;
  if (dx < 0.01 || widthSquared < 0.012 ** 2) return null;

  const iris = mean(eye.iris.map((index) => landmarks[index]));
  // Project onto the eye-corner axes so head roll and eyelid motion do not change
  // the reference used for the iris. The eyelids are only used to measure a blink.
  const perpendicularOffset = (point: Landmark) =>
    (dx * (point.y - left.y) * verticalScale - dy * (point.x - left.x)) / widthSquared;
  return {
    x: (dx * (iris.x - left.x) + dy * (iris.y - left.y) * verticalScale) / widthSquared,
    y: 0.5 + 3 * perpendicularOffset(iris),
    openness: Math.abs(perpendicularOffset(lower) - perpendicularOffset(upper)),
    // A partly occluded iris is less reliable, but either eye can still contribute.
    quality: Math.max(0.05, Math.min(1, Math.abs(perpendicularOffset(lower) - perpendicularOffset(upper)) / 0.16)),
  };
}

/** Extracts camera-relative iris and head geometry from MediaPipe's 478-point face mesh. */
export function extractGazeSample(landmarks: Landmark[], timestampMs: number, brightness?: number, imageAspectRatio = 1): GazeSample | null {
  if (landmarks.length < 478 || !Number.isFinite(timestampMs) || (brightness !== undefined && !Number.isFinite(brightness)) ||
    !Number.isFinite(imageAspectRatio) || imageAspectRatio <= 0) return null;
  const needed = [1, 10, 152, 234, 454, 33, 133, 159, 145, 263, 362, 386, 374, ...RIGHT_EYE.iris, ...LEFT_EYE.iris];
  if (needed.some((index) => !landmarks[index] || !Number.isFinite(landmarks[index].x) || !Number.isFinite(landmarks[index].y))) return null;
  // MediaPipe scales x by image width and y by image height.
  const verticalScale = 1 / imageAspectRatio;
  const right = eyeFeatures(landmarks, RIGHT_EYE, verticalScale);
  const left = eyeFeatures(landmarks, LEFT_EYE, verticalScale);
  if (!right || !left) return null;

  const faceWidth = distance(landmarks[234], landmarks[454]);
  const faceHeight = distance(landmarks[10], landmarks[152]);
  if (faceWidth < 0.08 || faceHeight < 0.08) return null;
  const nose = landmarks[1];
  const cheekMidX = (landmarks[234].x + landmarks[454].x) / 2;
  const foreheadToChinY = (landmarks[10].y + landmarks[152].y) / 2;
  const weight = right.quality + left.quality;
  const x = (right.x * right.quality + left.x * left.quality) / weight;
  const y = (right.y * right.quality + left.y * left.quality) / weight;
  const openness = Math.min(right.openness, left.openness);
  const blink = openness < 0.07;
  const eyeAgreement = Math.max(0, 1 - Math.abs(right.x - left.x) * 1.5 - Math.abs(right.y - left.y) * 0.7);
  const lighting = brightness === undefined ? 1 : Math.max(0, Math.min(1, brightness / 0.16));
  const plausibleIris = x >= 0.05 && x <= 0.95 && y >= -0.4 && y <= 1.4;
  const confidence = blink || !plausibleIris ? 0 : Math.max(0, Math.min(1, eyeAgreement * lighting));

  return {
    x,
    y,
    headX: (nose.x - cheekMidX) / faceWidth,
    headY: (nose.y - foreheadToChinY) / faceHeight,
    faceCenterX: cheekMidX,
    faceCenterY: foreheadToChinY,
    faceScale: Math.hypot(faceWidth, faceHeight),
    openness,
    confidence,
    blink,
    timestampMs,
  };
}
