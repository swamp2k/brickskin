import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Undo2,
} from 'lucide-react';
import type { FrameRecord, OnionConfig } from '../types';
import { captureVideoFrame, type IngestedFrame } from '../engine/imageIngest';
import { computeGhostOpacity } from '../engine/compositor';

interface CaptureViewProps {
  frames: FrameRecord[];
  onion: OnionConfig;
  hasCleanPlate?: boolean;
  onUpdateOnion: (patch: Partial<OnionConfig>) => void;
  onCaptured: (frame: IngestedFrame) => Promise<void>;
  onCapturedCleanPlate?: (frame: IngestedFrame) => Promise<void>;
  onUndoLast: () => Promise<void>;
}

export function CaptureView({
  frames,
  onion,
  hasCleanPlate = false,
  onUpdateOnion,
  onCaptured,
  onCapturedCleanPlate,
  onUndoLast,
}: CaptureViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [showGrid, setShowGrid] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [flash, setFlash] = useState(false);
  const [plateSaved, setPlateSaved] = useState(false);

  // Start / restart camera stream
  useEffect(() => {
    let cancelled = false;
    setCameraReady(false);
    setError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(
        window.isSecureContext
          ? 'Camera API is not supported in this browser.'
          : 'Live camera requires HTTPS on mobile browsers. Open BrickSkin over HTTPS (or localhost) to use the camera.',
      );
      return;
    }

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (!cancelled) setCameraReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Camera permission denied';
          setError(`Could not open camera: ${msg}`);
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [facingMode]);

  // Draw onion-skin overlay of the last 1..5 captured frames onto the overlay canvas
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;

    const drawOverlay = async () => {
      const targetW = videoRef.current?.videoWidth || 1280;
      const targetH = videoRef.current?.videoHeight || 720;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.clearRect(0, 0, targetW, targetH);
      if (!onion.enabled || onion.opacity <= 0 || onion.prevCount <= 0 || frames.length === 0) {
        return;
      }

      const count = Math.min(5, onion.prevCount, frames.length);
      const bitmaps: Array<{ bmp: ImageBitmap; step: number }> = [];

      try {
        for (let step = count; step >= 1; step--) {
          const frame = frames[frames.length - step];
          if (!frame) continue;
          const bmp = await createImageBitmap(frame.blob);
          if (cancelled) {
            bmp.close();
            return;
          }
          bitmaps.push({ bmp, step });
        }

        ctx.clearRect(0, 0, targetW, targetH);
        for (const { bmp, step } of bitmaps) {
          const alpha = computeGhostOpacity(onion.opacity, step, count, onion.falloff);
          ctx.save();
          ctx.globalAlpha = alpha;
          // Cover-fit ghost image into viewfinder aspect
          const scale = Math.max(targetW / bmp.width, targetH / bmp.height);
          const drawW = bmp.width * scale;
          const drawH = bmp.height * scale;
          ctx.drawImage(bmp, (targetW - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);
          ctx.restore();
        }
      } finally {
        for (const { bmp } of bitmaps) {
          bmp.close();
        }
      }
    };

    drawOverlay();
    return () => {
      cancelled = true;
    };
  }, [frames, onion.enabled, onion.opacity, onion.prevCount, onion.falloff, cameraReady]);

  const handleShutter = useCallback(async () => {
    if (!videoRef.current || !cameraReady || capturing) return;
    setCapturing(true);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 140);
    try {
      const shot = await captureVideoFrame(videoRef.current, 1920);
      await onCaptured(shot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to capture photo');
    } finally {
      setCapturing(false);
    }
  }, [cameraReady, capturing, onCaptured]);

  const handleCapturePlate = useCallback(async () => {
    if (!videoRef.current || !cameraReady || capturing || !onCapturedCleanPlate) return;
    setCapturing(true);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 140);
    try {
      const shot = await captureVideoFrame(videoRef.current, 1920);
      await onCapturedCleanPlate(shot);
      setPlateSaved(true);
      window.setTimeout(() => setPlateSaved(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to capture clean plate');
    } finally {
      setCapturing(false);
    }
  }, [cameraReady, capturing, onCapturedCleanPlate]);

  // Space / Enter keyboard trigger (great for Bluetooth camera remotes)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        if (document.activeElement?.tagName === 'INPUT') return;
        e.preventDefault();
        void handleShutter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleShutter]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-mat">
      {/* Live Viewfinder */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-mat">
        {error ? (
          <div className="mx-6 max-w-sm rounded-2xl border border-hairline bg-slate-abs p-5 text-center">
            <AlertTriangle className="mx-auto mb-2.5 h-8 w-8 text-stud" />
            <p className="text-sm font-semibold text-chalk">Camera unavailable</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-ink">{error}</p>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-contain"
            />
            <canvas
              ref={overlayRef}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />

            {/* Rule of thirds grid */}
            {showGrid && (
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/10" />
                ))}
              </div>
            )}

            {/* Shutter flash */}
            {flash && (
              <div className="pointer-events-none absolute inset-0 bg-white/75 transition-opacity" />
            )}

            {/* Top HUD */}
            <div className="absolute top-3 right-3 left-3 flex items-center justify-between">
              <div className="rounded-lg bg-mat/80 px-2.5 py-1 font-mono text-xs tabular-nums text-chalk ring-1 ring-white/10 backdrop-blur-xs">
                {frames.length} {frames.length === 1 ? 'frame' : 'frames'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGrid((g) => !g)}
                  className={`rounded-xl p-2 backdrop-blur-xs transition ${
                    showGrid
                      ? 'bg-stud text-mat'
                      : 'bg-mat/75 text-chalk ring-1 ring-white/10'
                  }`}
                  aria-label="Toggle grid"
                >
                  <Grid3X3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                  }
                  className="rounded-xl bg-mat/75 p-2 text-chalk ring-1 ring-white/10 backdrop-blur-xs active:scale-95"
                  aria-label="Flip camera"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Live Onion Controls + Shutter Bar */}
      <div className="safe-bottom shrink-0 border-t border-hairline bg-slate-abs px-4 pt-3 pb-4">
        <div className="mb-4 flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => onUpdateOnion({ enabled: !onion.enabled })}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-2 font-semibold transition ${
              onion.enabled ? 'bg-stud text-mat' : 'bg-keycap text-muted-ink'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Onion</span>
          </button>

          <input
            type="range"
            min={0}
            max={90}
            value={Math.round(onion.opacity * 100)}
            onChange={(e) =>
              onUpdateOnion({ opacity: Number(e.target.value) / 100, enabled: true })
            }
            className="range-stud flex-1"
          />

          <div className="flex items-center gap-1">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onUpdateOnion({ prevCount: n, enabled: true })}
                className={`h-8 w-8 rounded-lg font-mono font-semibold transition ${
                  onion.prevCount === n
                    ? 'bg-stud text-mat'
                    : 'bg-keycap text-muted-ink'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={frames.length === 0}
            onClick={() => void onUndoLast()}
            className="flex items-center gap-1.5 rounded-xl bg-keycap px-3.5 py-2.5 text-xs font-medium text-chalk disabled:opacity-30 active:scale-95"
          >
            <Undo2 className="h-4 w-4" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            disabled={!cameraReady || capturing}
            onClick={() => void handleShutter()}
            className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-chalk bg-brick text-chalk shadow-lg shadow-brick/30 transition active:scale-90 disabled:opacity-40"
            aria-label="Capture frame"
          >
            <Camera className="h-7 w-7" />
          </button>

          {onCapturedCleanPlate ? (
            <button
              type="button"
              disabled={!cameraReady || capturing}
              onClick={() => void handleCapturePlate()}
              className={`flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium transition active:scale-95 disabled:opacity-30 ${
                plateSaved
                  ? 'bg-stud text-mat'
                  : 'bg-keycap text-chalk hover:bg-keycap-hover'
              }`}
              title="Capture empty set as clean plate"
            >
              {plateSaved ? (
                <Check className="h-4 w-4" />
              ) : (
                <ImageIcon className={`h-4 w-4 ${hasCleanPlate ? 'text-stud' : 'text-muted-ink'}`} />
              )}
              <span>{plateSaved ? 'Saved' : 'Plate'}</span>
            </button>
          ) : (
            <div className="w-20 text-right text-[11px] text-muted-ink">
              Space / remote
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
