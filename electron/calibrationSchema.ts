export const CALIBRATION_VERSION = 3;

export interface CalibrationProfile {
  version: 1 | 2 | typeof CALIBRATION_VERSION;
  cameraId: string;
  screenWidth: number;
  screenHeight: number;
  createdAt: number;
  coefficientsX: [number, number, number, number, number];
  coefficientsY: [number, number, number, number, number];
  baselineHeadX: number;
  baselineHeadY: number;
  baselineFaceCenterX?: number;
  baselineFaceCenterY?: number;
  baselineFaceScale?: number;
  validationError: number;
}

export function validateCalibrationProfile(input: unknown): CalibrationProfile | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const allowedKeys = [
    'version', 'cameraId', 'screenWidth', 'screenHeight', 'createdAt',
    'coefficientsX', 'coefficientsY', 'baselineHeadX', 'baselineHeadY',
    'baselineFaceCenterX', 'baselineFaceCenterY', 'baselineFaceScale', 'validationError',
  ];
  if (Object.keys(value).some((key) => !allowedKeys.includes(key))) return null;
  const coefficientsValid = (items: unknown): items is CalibrationProfile['coefficientsX'] =>
    Array.isArray(items) && items.length === 5 && items.every((item) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) < 100);
  const faceFields = [value.baselineFaceCenterX, value.baselineFaceCenterY, value.baselineFaceScale];
  const hasFaceFields = faceFields.some((field) => field !== undefined);
  if (hasFaceFields && (faceFields.some((field) => typeof field !== 'number' || !Number.isFinite(field)) ||
    (value.baselineFaceCenterX as number) < 0 || (value.baselineFaceCenterX as number) > 1 ||
    (value.baselineFaceCenterY as number) < 0 || (value.baselineFaceCenterY as number) > 1 ||
    (value.baselineFaceScale as number) < 0.05 || (value.baselineFaceScale as number) > 2)) return null;
  if ((value.version !== 1 && value.version !== 2 && value.version !== CALIBRATION_VERSION) || typeof value.cameraId !== 'string' || value.cameraId.length > 256 ||
    typeof value.screenWidth !== 'number' || !Number.isInteger(value.screenWidth) || value.screenWidth < 320 || value.screenWidth > 16000 ||
    typeof value.screenHeight !== 'number' || !Number.isInteger(value.screenHeight) || value.screenHeight < 240 || value.screenHeight > 16000 ||
    typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt) || value.createdAt < 0 ||
    !coefficientsValid(value.coefficientsX) || !coefficientsValid(value.coefficientsY) ||
    typeof value.baselineHeadX !== 'number' || !Number.isFinite(value.baselineHeadX) || Math.abs(value.baselineHeadX) > 2 ||
    typeof value.baselineHeadY !== 'number' || !Number.isFinite(value.baselineHeadY) || Math.abs(value.baselineHeadY) > 2 ||
    typeof value.validationError !== 'number' || !Number.isFinite(value.validationError) || value.validationError < 0 || value.validationError > 1) return null;
  return {
    version: value.version,
    cameraId: value.cameraId,
    screenWidth: value.screenWidth,
    screenHeight: value.screenHeight,
    createdAt: value.createdAt,
    coefficientsX: [...value.coefficientsX] as CalibrationProfile['coefficientsX'],
    coefficientsY: [...value.coefficientsY] as CalibrationProfile['coefficientsY'],
    baselineHeadX: value.baselineHeadX,
    baselineHeadY: value.baselineHeadY,
    ...(hasFaceFields ? {
      baselineFaceCenterX: value.baselineFaceCenterX as number,
      baselineFaceCenterY: value.baselineFaceCenterY as number,
      baselineFaceScale: value.baselineFaceScale as number,
    } : {}),
    validationError: value.validationError,
  };
}
