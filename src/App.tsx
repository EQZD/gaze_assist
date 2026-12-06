import { useCallback, useEffect, useRef, useState } from 'react';

type CameraStatus = 'idle' | 'requesting' | 'active' | 'error';

const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: 'user',
    width: { ideal: 1280 },
    height: { ideal: 720 },
  },
};

function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Доступ к камере не предоставлен. Разрешите его в Windows и перезапустите проверку.';
    if (error.name === 'NotFoundError') return 'Камера не найдена. Подключите веб-камеру и повторите попытку.';
    if (error.name === 'NotReadableError') return 'Камера занята другим приложением или недоступна.';
  }
  return 'Не удалось получить изображение с камеры.';
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [message, setMessage] = useState('Камера ещё не запущена.');

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setStatus('requesting');
    setMessage('Запрашиваем доступ к веб-камере…');

    try {
      const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStatus('active');
      setMessage('Изображение с камеры получено. Распознавание лица будет добавлено на следующем этапе.');
    } catch (error) {
      setStatus('error');
      setMessage(describeCameraError(error));
    }
  }, [stopCamera]);

  const handleStopCamera = useCallback(() => {
    stopCamera();
    setStatus('idle');
    setMessage('Камера остановлена. Её можно запустить снова.');
  }, [stopCamera]);

  useEffect(() => {
    void startCamera();
    return stopCamera;
  }, [startCamera, stopCamera]);

  return (
    <main className="camera-check">
      <section className="panel" aria-labelledby="page-title">
        <p className="eyebrow">Gaze Assistant · этап 1–2</p>
        <h1 id="page-title">Проверка камеры</h1>
        <p className={`status status-${status}`} role="status">{message}</p>

        <div className="video-frame">
          <video ref={videoRef} autoPlay muted playsInline aria-label="Предпросмотр изображения с веб-камеры" />
          {status !== 'active' && <span className="video-placeholder">Нет видеопотока</span>}
        </div>

        <div className="actions">
          <button type="button" onClick={() => void startCamera()} disabled={status === 'requesting'}>
            {status === 'requesting' ? 'Подключаем…' : status === 'active' ? 'Перезапустить камеру' : 'Включить камеру'}
          </button>
          {status === 'active' && <button className="secondary" type="button" onClick={handleStopCamera}>Остановить</button>}
        </div>
      </section>
    </main>
  );
}
