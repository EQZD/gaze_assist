import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { TrackingFrame } from './types';

const EYE_POINTS = [
  33, 133, 159, 145, 160, 144, 161, 153, 158, 157, 154, 155,
  263, 362, 386, 374, 385, 380, 384, 381, 387, 388, 373, 390,
  468, 469, 470, 471, 472, 473, 474, 475, 476, 477,
];

interface DiagnosticOverlayProps {
  frame: TrackingFrame | null;
  videoRef: RefObject<HTMLVideoElement | null>;
}

export function DiagnosticOverlay({ frame, videoRef }: DiagnosticOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.scale(pixelRatio, pixelRatio);
    context.clearRect(0, 0, width, height);
    if (!frame || frame.faceCount !== 1 || video.videoWidth === 0 || video.videoHeight === 0) return;

    const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
    const imageWidth = video.videoWidth * scale;
    const imageHeight = video.videoHeight * scale;
    const offsetX = (width - imageWidth) / 2;
    const offsetY = (height - imageHeight) / 2;
    context.fillStyle = '#75f7c5';
    for (const index of EYE_POINTS) {
      const landmark = frame.landmarks[0][index];
      if (!landmark) continue;
      const x = offsetX + (1 - landmark.x) * imageWidth;
      const y = offsetY + landmark.y * imageHeight;
      context.beginPath();
      context.arc(x, y, index >= 468 ? 3 : 2, 0, Math.PI * 2);
      context.fill();
    }
  }, [frame, videoRef]);

  return <canvas ref={canvasRef} className="tracking-overlay" aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
