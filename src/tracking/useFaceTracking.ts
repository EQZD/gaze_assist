import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackingFrame, WorkerMessage } from './types';

export type CameraStatus = 'idle' | 'requesting' | 'active' | 'error';
export type TrackingStatus = 'loading' | 'ready' | 'error';

const CAMERA_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: 'user',
  width: { ideal: 1280 },
  height: { ideal: 720 },
};

export function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      return 'Доступ к камере запрещён. Разрешите его в параметрах Windows.';
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'Камера не найдена. Подключите веб-камеру и повторите попытку.';
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return 'Камера занята другим приложением или была отключена.';
    }
    if (error.name === 'OverconstrainedError') {
      return 'Выбранная камера недоступна. Выберите другую камеру.';
    }
  }
  return error instanceof Error ? error.message : 'Не удалось включить камеру.';
}

export function canReconnectCamera(
  wanted: boolean,
  active: boolean,
  requesting: boolean,
  retryPending: boolean,
  selectedId: string | undefined,
  availableIds: string[],
): boolean {
  return wanted && !active && !requesting && !retryPending &&
    availableIds.some((deviceId) => !selectedId || deviceId === selectedId);
}

export function useFaceTracking() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const generationRef = useRef(0);
  const workerBusyRef = useRef(false);
  const workerReadyRef = useRef(false);
  const lastVideoTimeRef = useRef(-1);
  const selectedCameraIdRef = useRef<string | undefined>(undefined);
  const cameraWantedRef = useRef(false);
  const requestingCameraRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const restartCameraAfterWorkerRef = useRef(false);
  const [workerEpoch, setWorkerEpoch] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [trackingStatus, setTrackingStatus] = useState<TrackingStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<TrackingFrame | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(null);

  const refreshCameras = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCameras(devices.filter((device) => device.kind === 'videoinput'));
    } catch {
      setCameras([]);
    }
  }, []);

  const releaseCamera = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    generationRef.current += 1;
    requestingCameraRef.current = false;
    for (const track of streamRef.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    workerBusyRef.current = false;
    lastVideoTimeRef.current = -1;
    setFrame(null);
    setActiveCameraId(null);
    setCameraStatus('idle');
  }, []);

  const stopCamera = useCallback(() => {
    cameraWantedRef.current = false;
    releaseCamera();
  }, [releaseCamera]);

  const startCamera = useCallback(async function startCamera(deviceId?: string, reconnectAttempt = 0) {
    releaseCamera();
    const generation = generationRef.current;
    cameraWantedRef.current = true;
    requestingCameraRef.current = true;
    selectedCameraIdRef.current = deviceId;
    setError(null);
    setCameraStatus('requesting');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { ...CAMERA_CONSTRAINTS, deviceId: { exact: deviceId } } : CAMERA_CONSTRAINTS,
      });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) throw new Error('Предпросмотр камеры недоступен.');
      streamRef.current = stream;
      video.srcObject = stream;
      await video.play();
      if (generation !== generationRef.current) return;
      requestingCameraRef.current = false;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('Видеопоток не содержит изображения.');
      track.onended = () => {
        if (generation !== generationRef.current) return;
        releaseCamera();
        setError('Камера отключилась. Подключите её и повторите попытку.');
        setCameraStatus('error');
        void refreshCameras();
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          if (cameraWantedRef.current) void startCamera(deviceId, 1);
        }, 1500);
      };
      setActiveCameraId(track.getSettings().deviceId ?? deviceId ?? null);
      setCameraStatus('active');
      void refreshCameras();
    } catch (failure) {
      if (generation !== generationRef.current) return;
      requestingCameraRef.current = false;
      stream?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setFrame(null);
      setActiveCameraId(null);
      setError(describeCameraError(failure));
      setCameraStatus('error');
      if (reconnectAttempt > 0 && reconnectAttempt < 3) {
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          if (cameraWantedRef.current) void startCamera(deviceId, reconnectAttempt + 1);
        }, reconnectAttempt * 3000);
      }
    }
  }, [refreshCameras, releaseCamera]);

  const retry = useCallback(async () => {
    if (trackingStatus === 'error') {
      restartCameraAfterWorkerRef.current = true;
      setTrackingStatus('loading');
      setWorkerEpoch((epoch) => epoch + 1);
      return;
    }
    await startCamera(selectedCameraIdRef.current);
  }, [startCamera, trackingStatus]);

  useEffect(() => {
    const worker = new Worker(new URL('./faceWorker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.type === 'ready') {
        workerReadyRef.current = true;
        setTrackingStatus('ready');
        return;
      }
      if (event.data.type === 'frame') {
        if (event.data.generation === generationRef.current) {
          workerBusyRef.current = false;
          if (streamRef.current) setFrame(event.data.frame);
        }
      } else {
        if (event.data.generation !== undefined && event.data.generation !== generationRef.current) return;
        workerBusyRef.current = false;
        workerReadyRef.current = false;
        setFrame(null);
        setTrackingStatus('error');
        setError(`Распознавание лица: ${event.data.message}`);
      }
    };
    worker.onerror = () => {
      workerBusyRef.current = false;
      workerReadyRef.current = false;
      setFrame(null);
      setTrackingStatus('error');
      setError('Модуль распознавания лица не запустился.');
    };
    worker.postMessage({
      type: 'init',
      wasmUrl: new URL('vision/wasm/', document.baseURI).href,
      modelUrl: new URL('vision/face_landmarker.task', document.baseURI).href,
    });
    if (restartCameraAfterWorkerRef.current) {
      restartCameraAfterWorkerRef.current = false;
      void startCamera(selectedCameraIdRef.current);
    }
    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      const activeWorker = workerRef.current;
      if (!workerReadyRef.current || !activeWorker || !streamRef.current || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || workerBusyRef.current) return;
      if (video.currentTime === lastVideoTimeRef.current) return;
      workerBusyRef.current = true;
      lastVideoTimeRef.current = video.currentTime;
      const generation = generationRef.current;
      try {
        const bitmap = await createImageBitmap(video);
        if (!streamRef.current || workerRef.current !== activeWorker || generation !== generationRef.current) {
          bitmap.close();
          workerBusyRef.current = false;
          return;
        }
        activeWorker.postMessage({ type: 'frame', bitmap, timestamp: performance.now(), generation }, [bitmap]);
      } catch {
        workerBusyRef.current = false;
      }
    }, 90);
    void refreshCameras();
    const onDeviceChange = async () => {
      await refreshCameras();
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const selectedId = selectedCameraIdRef.current;
        if (canReconnectCamera(cameraWantedRef.current, Boolean(streamRef.current), requestingCameraRef.current,
          reconnectTimerRef.current !== null, selectedId,
          devices.filter((device) => device.kind === 'videoinput').map((device) => device.deviceId))) {
          void startCamera(selectedId);
        }
      } catch {
        // The next device change or explicit retry will attempt enumeration again.
      }
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      window.clearInterval(interval);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      releaseCamera();
      workerRef.current = null;
      workerReadyRef.current = false;
      worker.postMessage({ type: 'dispose' });
      worker.terminate();
    };
  }, [refreshCameras, startCamera, releaseCamera, workerEpoch]);

  return {
    videoRef,
    cameraStatus,
    trackingStatus,
    error,
    frame,
    cameras,
    activeCameraId,
    startCamera,
    stopCamera,
    refreshCameras,
    retry,
  };
}
