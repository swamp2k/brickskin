import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CopyPlus,
  ImagePlus,
  Layers,
  Loader2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AspectRatioOption,
  FrameRecord,
  FrameTransform,
  MaskFillMode,
  OnionBlendMode,
  OnionConfig,
  ProjectRecord,
  SmoothingMode,
} from '../types';
import { DEFAULT_TRANSFORM } from '../types';
import { FrameBitmapCache } from '../engine/bitmapCache';
import {
  composeFrameToCanvas,
  computeCanvasSize,
  expandTimeline,
} from '../engine/compositor';
import type { SamPoint } from '../engine/samClient';
import { Filmstrip } from './Filmstrip';

type ToolTab = 'mask' | 'track' | 'onion' | 'align' | 'polish' | 'timing';
type BrushMode = 'erase' | 'restore';

interface EditorViewProps {
  project: ProjectRecord;
  frames: FrameRecord[];
  activeIndex: number;
  isImporting: boolean;
  importProgress: string | null;
  processingStatus: string | null;
  onSelectFrame: (index: number) => void;
  onImportClick: () => void;
  onGoCapture: () => void;
  onUpdateOnion: (patch: Partial<OnionConfig>) => void;
  onUpdateProject: (patch: Partial<ProjectRecord>) => void;
  onUpdateFrameTransform: (frameId: string, transform: FrameTransform) => void;
  onApplyTransformToFollowing: (fromIndex: number, transform: FrameTransform) => void;
  onUpdateFrameMask: (frameId: string, maskBlob: Blob | undefined) => void;
  onCarryMaskForward: (fromIndex: number, maskBlob: Blob | undefined, count?: number) => void;
  onUseFrameAsCleanPlate: (frame: FrameRecord) => void;
  onAutoBrewCleanPlate: () => void;
  samAvailable: boolean;
  onSamPreview: (points: SamPoint[]) => Promise<boolean>;
  onSamTrackAll: (points: SamPoint[]) => Promise<boolean>;
  onAutoStabilize: () => void;
  onResetStabilize: () => void;
  onAutoDeflicker: () => void;
  onResetDeflicker: () => void;
  onMoveFrame: (from: number, to: number) => void;
  onDuplicateFrame: (index: number) => void;
  onDeleteFrame: (frameId: string) => void;
  onChangeHold: (frameId: string, hold: number) => void;
}

const BLEND_MODES: Array<{ value: OnionBlendMode; label: string }> = [
  { value: 'source-over', label: 'Norm' },
  { value: 'screen', label: 'Screen' },
  { value: 'difference', label: 'Diff' },
];

const ASPECT_OPTIONS: AspectRatioOption[] = ['auto', '16:9', '9:16', '4:3', '1:1'];

const SMOOTH_MODES: Array<{ value: SmoothingMode; label: string }> = [
  { value: 'off', label: '1x' },
  { value: 'blend-2x', label: 'Blend' },
  { value: 'flow-2x', label: 'Flow' },
];

const MAX_UNDO_PER_FRAME = 15;

function canvasHasOpaquePixels(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0) return true;
  }
  return false;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export function EditorView({
  project,
  frames,
  activeIndex,
  isImporting,
  importProgress,
  processingStatus,
  onSelectFrame,
  onImportClick,
  onGoCapture,
  onUpdateOnion,
  onUpdateProject,
  onUpdateFrameTransform,
  onApplyTransformToFollowing,
  onUpdateFrameMask,
  onCarryMaskForward,
  onUseFrameAsCleanPlate,
  onAutoBrewCleanPlate,
  samAvailable,
  onSamPreview,
  onSamTrackAll,
  onAutoStabilize,
  onResetStabilize,
  onAutoDeflicker,
  onResetDeflicker,
  onMoveFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onChangeHold,
}: EditorViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cacheRef = useRef<FrameBitmapCache | null>(null);
  if (!cacheRef.current) {
    cacheRef.current = new FrameBitmapCache(36);
  }

  // Live offscreen mask canvas for 60fps brush painting on the active frame
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskFrameIdRef = useRef<string | null>(null);
  const undoStacksRef = useRef<Map<string, ImageData[]>>(new Map());
  const cleanPlateBitmapRef = useRef<ImageBitmap | null>(null);

  const [activeTool, setActiveTool] = useState<ToolTab>('mask');
  const [brushMode, setBrushMode] = useState<BrushMode>('erase');
  const [brushRadius, setBrushRadius] = useState(26);
  const [trackPointLabel, setTrackPointLabel] = useState<1 | 0>(1);
  const [trackPoints, setTrackPoints] = useState<SamPoint[]>([]);
  const [trackPreviewVerified, setTrackPreviewVerified] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [nudgeStep, setNudgeStep] = useState<1 | 5>(1);
  const [renderTick, setRenderTick] = useState(0);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string, ms = 2000) => {
    setStatusToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setStatusToast(null);
      toastTimerRef.current = null;
    }, ms);
  }, []);

  // Brush stroke state
  const paintingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  // Drag-to-align state on canvas
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  const activeFrame = frames[activeIndex];
  const maskFillMode: MaskFillMode = project.maskFillMode ?? 'chroma-green';
  const smoothingMode: SmoothingMode = project.smoothingMode ?? 'off';

  const slots = useMemo(() => expandTimeline(frames), [frames]);

  const canvasSize = useMemo(
    () => computeCanvasSize(frames, project.aspectRatio, 1080),
    [frames, project.aspectRatio],
  );

  // Ensure live mask canvas matches working canvas size
  const ensureMaskCanvas = useCallback(
    (w: number, h: number): HTMLCanvasElement => {
      if (!maskCanvasRef.current) {
        maskCanvasRef.current = document.createElement('canvas');
      }
      if (maskCanvasRef.current.width !== w || maskCanvasRef.current.height !== h) {
        maskCanvasRef.current.width = w;
        maskCanvasRef.current.height = h;
      }
      return maskCanvasRef.current;
    },
    [],
  );

  // Clean up bitmap cache & clean plate bitmap on unmount
  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      cache?.clear();
      cleanPlateBitmapRef.current?.close();
      cleanPlateBitmapRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Decode project clean plate bitmap if present
  useEffect(() => {
    let cancelled = false;
    if (!project.cleanPlateBlob) {
      cleanPlateBitmapRef.current?.close();
      cleanPlateBitmapRef.current = null;
      setRenderTick((t) => t + 1);
      return;
    }
    createImageBitmap(project.cleanPlateBlob)
      .then((bmp) => {
        if (cancelled) {
          bmp.close();
          return;
        }
        cleanPlateBitmapRef.current?.close();
        cleanPlateBitmapRef.current = bmp;
        setRenderTick((t) => t + 1);
      })
      .catch(() => {
        // Ignore malformed clean plate blob
      });
    return () => {
      cancelled = true;
    };
  }, [project.cleanPlateBlob]);

  // Sync live mask canvas whenever active frame or its saved maskBlob changes
  useEffect(() => {
    const mc = ensureMaskCanvas(canvasSize.width, canvasSize.height);
    const mctx = mc.getContext('2d');
    if (!mctx) return;

    if (!activeFrame) {
      mctx.clearRect(0, 0, mc.width, mc.height);
      maskFrameIdRef.current = null;
      setUndoDepth(0);
      return;
    }

    const frameId = activeFrame.id;
    maskFrameIdRef.current = frameId;
    setUndoDepth(undoStacksRef.current.get(frameId)?.length ?? 0);

    // Don't clobber the live canvas mid-stroke
    if (paintingRef.current) return;

    let cancelled = false;
    mctx.clearRect(0, 0, mc.width, mc.height);

    if (!activeFrame.maskBlob) {
      setRenderTick((t) => t + 1);
      return;
    }

    createImageBitmap(activeFrame.maskBlob)
      .then((bmp) => {
        if (cancelled || maskFrameIdRef.current !== frameId) {
          bmp.close();
          return;
        }
        mctx.clearRect(0, 0, mc.width, mc.height);
        mctx.drawImage(bmp, 0, 0, mc.width, mc.height);
        bmp.close();
        setRenderTick((t) => t + 1);
      })
      .catch(() => {
        // Ignore decode failure
      });

    return () => {
      cancelled = true;
    };
  }, [activeFrame?.id, activeFrame?.maskBlob, canvasSize.width, canvasSize.height, ensureMaskCanvas]);

  // Prefetch active frame and surrounding onion-skin frames
  useEffect(() => {
    if (frames.length === 0) return;
    let cancelled = false;
    cacheRef.current
      ?.prefetchWindow(frames, activeIndex, Math.max(6, project.onion.prevCount + 1), 3)
      .then(() => {
        if (!cancelled) setRenderTick((t) => t + 1);
      });
    return () => {
      cancelled = true;
    };
  }, [frames, activeIndex, project.onion.prevCount]);

  // Playback loop respecting per-frame hold and project FPS
  useEffect(() => {
    if (!isPlaying || slots.length === 0) return;
    let slotCursor = Math.max(
      0,
      slots.findIndex((s) => s.frameIndex === activeIndex),
    );
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, project.fps)));
    const timer = window.setInterval(() => {
      slotCursor = (slotCursor + 1) % slots.length;
      onSelectFrame(slots[slotCursor].frameIndex);
    }, intervalMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, project.fps, slots]);

  // Stop playback if frames become empty
  useEffect(() => {
    if (frames.length === 0 && isPlaying) {
      setIsPlaying(false);
    }
  }, [frames.length, isPlaying]);

  // If object tracking goes offline/signed out while selected, return to Mask rig
  useEffect(() => {
    if (!samAvailable && activeTool === 'track') {
      setActiveTool('mask');
    }
  }, [samAvailable, activeTool]);

  // Reset track points when switching frames
  useEffect(() => {
    setTrackPoints([]);
    setTrackPreviewVerified(false);
  }, [activeFrame?.id]);

  // Synchronous stage draw helper (also invoked directly during 60fps brush strokes)
  const drawStageNow = useCallback(() => {
    const canvas = canvasRef.current;
    const cache = cacheRef.current;
    if (!canvas || !cache) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== canvasSize.width || canvas.height !== canvasSize.height) {
      canvas.width = canvasSize.width;
      canvas.height = canvasSize.height;
    }

    const activeId = frames[activeIndex]?.id;

    composeFrameToCanvas(ctx, canvasSize.width, canvasSize.height, {
      frames,
      activeIndex,
      getBitmap: (f) => cache.getSync(f.id),
      getMask: (f) => {
        if (!isPlaying && f.id === activeId && maskFrameIdRef.current === f.id && maskCanvasRef.current) {
          return maskCanvasRef.current;
        }
        return cache.getMaskSync(f.id, f.maskBlob);
      },
      maskFillMode,
      cleanPlateBitmap: cleanPlateBitmapRef.current,
      onion:
        isPlaying && !project.bakeOnion
          ? { ...project.onion, enabled: false }
          : project.onion,
      forExport: isPlaying && project.bakeOnion,
      fit: project.aspectRatio === 'auto' ? 'contain' : 'cover',
      deflickerStrength: project.deflickerStrength ?? 1,
    });
  }, [
    frames,
    activeIndex,
    canvasSize.width,
    canvasSize.height,
    maskFillMode,
    project.onion,
    project.aspectRatio,
    project.bakeOnion,
    project.deflickerStrength,
    isPlaying,
  ]);

  useEffect(() => {
    drawStageNow();
  }, [drawStageNow, renderTick]);

  const persistActiveMask = useCallback(
    async (frameId: string) => {
      const mc = maskCanvasRef.current;
      if (!mc) return;
      if (!canvasHasOpaquePixels(mc)) {
        cacheRef.current?.evictMask(frameId);
        onUpdateFrameMask(frameId, undefined);
        return;
      }
      const blob = await canvasToPngBlob(mc);
      if (blob) {
        onUpdateFrameMask(frameId, blob);
      }
    },
    [onUpdateFrameMask],
  );

  const handleUndoMask = useCallback(() => {
    if (!activeFrame) return;
    const stack = undoStacksRef.current.get(activeFrame.id);
    if (!stack || stack.length === 0) return;
    const snap = stack.pop();
    if (!snap) return;
    setUndoDepth(stack.length);

    const mc = ensureMaskCanvas(canvasSize.width, canvasSize.height);
    const mctx = mc.getContext('2d');
    if (!mctx) return;
    mctx.clearRect(0, 0, mc.width, mc.height);
    if (snap.width === mc.width && snap.height === mc.height) {
      mctx.putImageData(snap, 0, 0);
    }
    drawStageNow();
    void persistActiveMask(activeFrame.id);
  }, [activeFrame, canvasSize.width, canvasSize.height, drawStageNow, ensureMaskCanvas, persistActiveMask]);

  // Keyboard shortcut: Cmd/Ctrl+Z for mask undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && activeTool === 'mask') {
        e.preventDefault();
        handleUndoMask();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, handleUndoMask]);

  const handleClearFrameMask = useCallback(
    (frameId: string) => {
      if (activeFrame?.id === frameId && maskCanvasRef.current) {
        const mc = maskCanvasRef.current;
        const mctx = mc.getContext('2d');
        if (mctx) {
          const stack = undoStacksRef.current.get(frameId) ?? [];
          stack.push(mctx.getImageData(0, 0, mc.width, mc.height));
          if (stack.length > MAX_UNDO_PER_FRAME) stack.shift();
          undoStacksRef.current.set(frameId, stack);
          setUndoDepth(stack.length);
          mctx.clearRect(0, 0, mc.width, mc.height);
        }
        drawStageNow();
      }
      cacheRef.current?.evictMask(frameId);
      onUpdateFrameMask(frameId, undefined);
    },
    [activeFrame?.id, drawStageNow, onUpdateFrameMask],
  );

  const nudge = (delta: Partial<FrameTransform>) => {
    if (!activeFrame) return;
    const t = activeFrame.transform;
    onUpdateFrameTransform(activeFrame.id, {
      dx: Math.round((t.dx + (delta.dx ?? 0)) * 10) / 10,
      dy: Math.round((t.dy + (delta.dy ?? 0)) * 10) / 10,
      rotation: Math.round((t.rotation + (delta.rotation ?? 0)) * 10) / 10,
      scale: Math.max(0.5, Math.min(2.5, Math.round((t.scale + (delta.scale ?? 0)) * 100) / 100)),
    });
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvasSize.width,
      y: ((e.clientY - rect.top) / rect.height) * canvasSize.height,
    };
  };

  const paintDab = (pt: { x: number; y: number }, prev: { x: number; y: number } | null) => {
    const mc = ensureMaskCanvas(canvasSize.width, canvasSize.height);
    const mctx = mc.getContext('2d');
    if (!mctx) return;

    // Scale brush radius relative to 1080px working width so brush feels consistent across aspect ratios
    const radius = Math.max(2, (brushRadius * canvasSize.width) / 960);

    mctx.save();
    mctx.globalCompositeOperation = brushMode === 'erase' ? 'source-over' : 'destination-out';
    mctx.strokeStyle = '#ffffff';
    mctx.fillStyle = '#ffffff';
    mctx.lineWidth = radius * 2;
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    mctx.beginPath();
    if (prev) {
      mctx.moveTo(prev.x, prev.y);
      mctx.lineTo(pt.x, pt.y);
      mctx.stroke();
    } else {
      mctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      mctx.fill();
    }
    mctx.restore();
    drawStageNow();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeFrame || isPlaying) return;

    if (activeTool === 'track' && samAvailable) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setTrackPoints((prev) => [...prev, { x, y, label: trackPointLabel }]);
      setTrackPreviewVerified(false);
      return;
    }

    if (activeTool === 'mask') {
      const mc = ensureMaskCanvas(canvasSize.width, canvasSize.height);
      const mctx = mc.getContext('2d');
      if (mctx) {
        const stack = undoStacksRef.current.get(activeFrame.id) ?? [];
        stack.push(mctx.getImageData(0, 0, mc.width, mc.height));
        if (stack.length > MAX_UNDO_PER_FRAME) stack.shift();
        undoStacksRef.current.set(activeFrame.id, stack);
        setUndoDepth(stack.length);
      }
      paintingRef.current = true;
      maskFrameIdRef.current = activeFrame.id;
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getCanvasPoint(e);
      lastPtRef.current = pt;
      paintDab(pt, null);
      return;
    }

    if (activeTool === 'align') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origDx: activeFrame.transform.dx,
        origDy: activeFrame.transform.dy,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeFrame) return;

    if (paintingRef.current && activeTool === 'mask') {
      const pt = getCanvasPoint(e);
      paintDab(pt, lastPtRef.current);
      lastPtRef.current = pt;
      return;
    }

    if (dragRef.current && activeTool === 'align' && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const scaleFactor = 1080 / rect.width;
      const dx = Math.round(dragRef.current.origDx + (e.clientX - dragRef.current.startX) * scaleFactor);
      const dy = Math.round(dragRef.current.origDy + (e.clientY - dragRef.current.startY) * scaleFactor);
      onUpdateFrameTransform(activeFrame.id, {
        ...activeFrame.transform,
        dx,
        dy,
      });
    }
  };

  const handlePointerUp = () => {
    if (paintingRef.current && activeFrame) {
      paintingRef.current = false;
      lastPtRef.current = null;
      void persistActiveMask(activeFrame.id);
    }
    dragRef.current = null;
  };

  const handleCarryToNext = () => {
    if (!activeFrame || !activeFrame.maskBlob || activeIndex >= frames.length - 1) return;
    onCarryMaskForward(activeIndex, activeFrame.maskBlob, 1);
    onSelectFrame(activeIndex + 1);
    showToast(`Copied mask to frame ${String(activeIndex + 2).padStart(2, '0')}`);
  };

  const handleSelectFillMode = (mode: MaskFillMode) => {
    onUpdateProject({ maskFillMode: mode });
  };

  if (frames.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-mat px-6 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-hairline bg-slate-abs text-brick">
          <Layers className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight text-chalk">
          Start your brick-film
        </h2>
        <p className="mt-2 max-w-[270px] text-sm leading-relaxed text-muted-ink">
          Bring in photos, a short video clip, or open the live camera with onion-skinning.
        </p>

        {isImporting && importProgress && (
          <div className="mt-5 rounded-xl border border-hairline bg-slate-abs px-4 py-2 text-xs font-medium text-chalk">
            {importProgress}
          </div>
        )}

        <div className="mt-7 flex w-full max-w-xs flex-col gap-3">
          <button
            type="button"
            disabled={isImporting}
            onClick={onImportClick}
            className="flex items-center justify-center gap-2 rounded-xl bg-brick px-5 py-3.5 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
          >
            <ImagePlus className="h-5 w-5" />
            Import photos or video
          </button>
          <button
            type="button"
            onClick={onGoCapture}
            className="flex items-center justify-center gap-2 rounded-xl border border-hairline bg-slate-abs px-5 py-3.5 text-sm font-semibold text-chalk transition hover:bg-keycap active:scale-[0.98]"
          >
            <Camera className="h-5 w-5 text-muted-ink" />
            Open live camera
          </button>
        </div>
      </div>
    );
  }

  const sizeDotPx = Math.max(8, Math.min(20, Math.round(brushRadius / 3)));

  const toolSelectEl = (
    <select
      aria-label="Tool"
      value={activeTool}
      onChange={(e) => {
        setIsPlaying(false);
        setActiveTool(e.target.value as ToolTab);
      }}
      className="cursor-pointer appearance-none rounded-full border border-hairline bg-keycap px-3 py-1.5 text-[12.5px] font-semibold whitespace-nowrap text-chalk outline-none transition hover:bg-keycap-hover"
    >
      <option value="mask">Mask rig</option>
      {samAvailable && <option value="track">Track object</option>}
      <option value="onion">Onion skin</option>
      <option value="align">Align</option>
      <option value="polish">Polish</option>
      <option value="timing">Timing</option>
    </select>
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-mat">
      {/* Stage Well + Aspect-Locked Stage Frame + Responsive Floating Studio Pill */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden px-3.5 pt-2 pb-3 min-[720px]:px-6 min-[720px]:pb-4">
        {/* True aspect-ratio stage that NEVER stretches vertically on mobile portrait */}
        <div
          className="relative flex max-h-full max-w-full shrink items-center justify-center overflow-hidden rounded-xl shadow-[0_22px_54px_rgba(0,0,0,0.58)] ring-1 ring-white/10"
          style={{
            aspectRatio: `${canvasSize.width} / ${canvasSize.height}`,
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`block h-full w-full ${
              (activeTool === 'mask' || activeTool === 'track') && !isPlaying
                ? 'cursor-crosshair touch-none'
                : activeTool === 'align' && !isPlaying
                  ? 'cursor-grab touch-none active:cursor-grabbing'
                  : ''
            }`}
          />

          {/* Interactive Track Object keep/exclude pins */}
          {activeTool === 'track' &&
            trackPoints.map((pt, idx) => (
              <button
                key={`${pt.x}-${pt.y}-${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTrackPoints((prev) => prev.filter((_, i) => i !== idx));
                  setTrackPreviewVerified(false);
                }}
                style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                className={`absolute z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold text-white shadow-md transition hover:scale-110 ${
                  pt.label === 1 ? 'bg-emerald-500' : 'bg-brick'
                }`}
                title="Tap dot to remove"
              >
                {pt.label === 1 ? '+' : '−'}
              </button>
            ))}
        </div>

        {/* Transient status / processing toast */}
        {(processingStatus || (isImporting && importProgress) || statusToast) && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-full border border-hairline bg-slate-abs/95 px-3.5 py-1.5 text-xs font-medium text-chalk shadow-xl backdrop-blur-md">
            {(processingStatus || isImporting) && (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brick" />
            )}
            <span className="truncate">
              {processingStatus ?? (isImporting ? importProgress : statusToast)}
            </span>
          </div>
        )}

        {/* Clean plate quick setup bar when Clean plate is active but not yet created */}
        {activeTool === 'mask' && maskFillMode === 'clean-plate' && !project.cleanPlateBlob && (
          <div className="z-10 flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-hairline bg-slate-abs/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur-md min-[720px]:absolute min-[720px]:bottom-[74px] min-[720px]:left-1/2 min-[720px]:-translate-x-1/2">
            <span className="text-muted-ink">No clean plate</span>
            {frames.length >= 2 && (
              <button
                type="button"
                disabled={!!processingStatus}
                onClick={onAutoBrewCleanPlate}
                className="inline-flex items-center gap-1 rounded-full bg-brick px-2.5 py-0.5 font-semibold text-white transition hover:brightness-110 active:scale-95 disabled:opacity-40"
              >
                <Sparkles className="h-3 w-3" />
                Auto-brew
              </button>
            )}
            {activeFrame && (
              <button
                type="button"
                disabled={!!processingStatus}
                onClick={() => onUseFrameAsCleanPlate(activeFrame)}
                className="rounded-full bg-keycap px-2.5 py-0.5 font-medium text-chalk transition hover:bg-keycap-hover active:scale-95 disabled:opacity-40"
              >
                Use frame
              </button>
            )}
          </div>
        )}

        {/* Responsive Floating Studio Pill:
            - Desktop/tablet (>= 720px): single sleek pill floating over lower edge of stage
            - Mobile (< 720px): tidy 2-row floating capsule beneath stage, zero horizontal overflow */}
        <div className="z-10 flex w-full max-w-[420px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-[18px] border border-hairline bg-slate-abs/95 px-2.5 py-2 shadow-[0_14px_36px_rgba(0,0,0,0.48)] backdrop-blur-md min-[720px]:absolute min-[720px]:bottom-5 min-[720px]:left-1/2 min-[720px]:w-auto min-[720px]:max-w-[calc(100%-24px)] min-[720px]:-translate-x-1/2 min-[720px]:flex-row min-[720px]:flex-nowrap min-[720px]:gap-2 min-[720px]:rounded-full min-[720px]:px-2.5 min-[720px]:py-1.5">
          {activeTool === 'mask' && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  <button
                    type="button"
                    onClick={() => setBrushMode('erase')}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      brushMode === 'erase'
                        ? 'bg-keycap text-chalk'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    Erase
                  </button>
                  <button
                    type="button"
                    onClick={() => setBrushMode('restore')}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      brushMode === 'restore'
                        ? 'bg-keycap text-chalk'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    Restore
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  {activeFrame?.maskBlob && activeIndex < frames.length - 1 && (
                    <button
                      type="button"
                      onClick={handleCarryToNext}
                      className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-hairline bg-mat text-muted-ink transition hover:bg-keycap hover:text-chalk active:scale-95"
                      title="Carry mask to next frame"
                      aria-label="Carry mask to next frame"
                    >
                      <CopyPlus className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={undoDepth === 0}
                    onClick={handleUndoMask}
                    className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-hairline bg-mat text-muted-ink transition hover:bg-keycap hover:text-chalk active:scale-95 disabled:opacity-35"
                    title="Undo stroke"
                    aria-label="Undo stroke"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  <button
                    type="button"
                    onClick={() => handleSelectFillMode('clean-plate')}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      maskFillMode === 'clean-plate'
                        ? 'bg-keycap text-chalk'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    {project.cleanPlateBlob && (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-stud" />
                    )}
                    Clean plate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectFillMode('chroma-green')}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      maskFillMode === 'chroma-green'
                        ? 'bg-keycap text-chalk'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-chroma" />
                    Chroma
                  </button>
                </div>

                <div className="flex items-center gap-1.5 px-1">
                  <span
                    className="shrink-0 rounded-full border-[1.5px] border-muted-ink"
                    style={{ width: `${sizeDotPx}px`, height: `${sizeDotPx}px` }}
                  />
                  <input
                    type="range"
                    min={8}
                    max={80}
                    value={brushRadius}
                    onChange={(e) => setBrushRadius(Number(e.target.value))}
                    aria-label="Brush size"
                    title="Brush size"
                    className="range-brick w-[72px] cursor-pointer min-[720px]:w-[88px]"
                  />
                </div>
              </div>
            </>
          )}

          {activeTool === 'track' && samAvailable && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  <button
                    type="button"
                    onClick={() => setTrackPointLabel(1)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      trackPointLabel === 1
                        ? 'bg-emerald-600 text-white'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    + Keep
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackPointLabel(0)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      trackPointLabel === 0
                        ? 'bg-brick text-white'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    − Exclude
                  </button>
                </div>

                <button
                  type="button"
                  disabled={trackPoints.length === 0 || !!processingStatus}
                  onClick={() => {
                    setTrackPoints([]);
                    setTrackPreviewVerified(false);
                  }}
                  className="rounded-full border border-hairline bg-mat px-2.5 py-1 text-[11px] font-medium text-muted-ink hover:bg-keycap hover:text-chalk disabled:opacity-35"
                >
                  Clear
                </button>
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                <span className="font-mono text-[11px] text-muted-ink">
                  {trackPoints.length === 0
                    ? 'Tap object'
                    : `${trackPoints.length} ${trackPoints.length === 1 ? 'dot' : 'dots'}`}
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={trackPoints.length === 0 || !!processingStatus}
                    onClick={async () => {
                      const ok = await onSamPreview(trackPoints);
                      if (ok) setTrackPreviewVerified(true);
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap transition disabled:opacity-40 ${
                      trackPreviewVerified
                        ? 'bg-keycap text-chalk hover:bg-keycap-hover'
                        : 'bg-brick text-white hover:brightness-110'
                    }`}
                  >
                    {trackPreviewVerified ? 'Re-preview' : 'Preview frame'}
                  </button>

                  {trackPreviewVerified && (
                    <button
                      type="button"
                      disabled={trackPoints.length === 0 || !!processingStatus}
                      onClick={async () => {
                        const ok = await onSamTrackAll(trackPoints);
                        if (ok) {
                          setTrackPoints([]);
                          setTrackPreviewVerified(false);
                          setActiveTool('mask');
                        }
                      }}
                      className="rounded-full bg-emerald-500 px-3 py-1 text-xs font-semibold whitespace-nowrap text-mat transition hover:brightness-110 disabled:opacity-40"
                    >
                      Approve & track all
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTool === 'onion' && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  <button
                    type="button"
                    onClick={() => onUpdateOnion({ enabled: true })}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                      project.onion.enabled ? 'bg-keycap text-chalk' : 'text-muted-ink'
                    }`}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateOnion({ enabled: false })}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                      !project.onion.enabled ? 'bg-keycap text-chalk' : 'text-muted-ink'
                    }`}
                  >
                    Off
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onUpdateOnion({ prevCount: n, enabled: true })}
                      className={`h-6 w-6 rounded-full font-mono text-[11px] font-semibold transition ${
                        project.onion.prevCount === n && project.onion.enabled
                          ? 'bg-brick text-white'
                          : 'bg-mat text-muted-ink hover:text-chalk'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  {BLEND_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => onUpdateOnion({ blendMode: m.value, enabled: true })}
                      className={`rounded-full px-2 py-1 text-[11px] font-medium whitespace-nowrap transition ${
                        project.onion.blendMode === m.value
                          ? 'bg-keycap text-chalk'
                          : 'text-muted-ink hover:text-chalk'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(project.onion.opacity * 100)}
                    onChange={(e) =>
                      onUpdateOnion({ opacity: Number(e.target.value) / 100, enabled: true })
                    }
                    aria-label="Onion opacity"
                    className="range-brick w-[72px] cursor-pointer min-[720px]:w-[84px]"
                  />
                  <span className="w-8 text-right font-mono text-[11px] tabular-nums text-muted-ink">
                    {Math.round(project.onion.opacity * 100)}%
                  </span>
                </div>
              </div>
            </>
          )}

          {activeTool === 'align' && activeFrame && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => nudge({ dx: -nudgeStep })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap active:scale-95"
                    aria-label="Nudge left"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ dy: -nudgeStep })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap active:scale-95"
                    aria-label="Nudge up"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ dy: nudgeStep })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap active:scale-95"
                    aria-label="Nudge down"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ dx: nudgeStep })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap active:scale-95"
                    aria-label="Nudge right"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNudgeStep((s) => (s === 1 ? 5 : 1))}
                    className="rounded-full border border-hairline bg-mat px-2 py-1 font-mono text-[11px] text-chalk"
                  >
                    {nudgeStep}px
                  </button>
                </div>
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => nudge({ rotation: -0.5 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap"
                    aria-label="Rotate left"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ rotation: 0.5 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap"
                    aria-label="Rotate right"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ scale: -0.01 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => nudge({ scale: 0.01 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-mat text-chalk hover:bg-keycap"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateFrameTransform(activeFrame.id, { ...DEFAULT_TRANSFORM })
                    }
                    className="rounded-full bg-mat px-2.5 py-1 text-[11px] font-medium text-muted-ink hover:bg-keycap hover:text-chalk"
                  >
                    Reset
                  </button>
                  {activeIndex < frames.length - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        onApplyTransformToFollowing(activeIndex, activeFrame.transform);
                        showToast('Applied alignment to following frames');
                      }}
                      className="rounded-full bg-keycap px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-chalk hover:bg-keycap-hover"
                    >
                      Apply →
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTool === 'polish' && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!!processingStatus || frames.length < 2}
                    onClick={onAutoStabilize}
                    className="rounded-full bg-keycap px-2.5 py-1 text-xs font-medium whitespace-nowrap text-chalk hover:bg-keycap-hover disabled:opacity-40"
                  >
                    Stabilize
                  </button>
                  <button
                    type="button"
                    disabled={!!processingStatus || frames.length < 2}
                    onClick={onAutoDeflicker}
                    className="rounded-full bg-keycap px-2.5 py-1 text-xs font-medium whitespace-nowrap text-chalk hover:bg-keycap-hover disabled:opacity-40"
                  >
                    Deflicker
                  </button>
                  <button
                    type="button"
                    disabled={!!processingStatus}
                    onClick={() => {
                      onResetStabilize();
                      onResetDeflicker();
                      showToast('Reset stabilize & deflicker');
                    }}
                    className="rounded-full bg-mat px-2 py-1 text-[11px] text-muted-ink hover:text-chalk disabled:opacity-40"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                <div className="flex items-center gap-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((project.deflickerStrength ?? 1) * 100)}
                    onChange={(e) =>
                      onUpdateProject({ deflickerStrength: Number(e.target.value) / 100 })
                    }
                    aria-label="Deflicker strength"
                    title="Deflicker strength"
                    className="range-brick w-[72px] cursor-pointer min-[720px]:w-[84px]"
                  />
                  <span className="w-8 font-mono text-[11px] tabular-nums text-muted-ink">
                    {Math.round((project.deflickerStrength ?? 1) * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px]">
                  {SMOOTH_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => onUpdateProject({ smoothingMode: m.value })}
                      className={`rounded-full px-2 py-1 text-[11px] font-medium whitespace-nowrap transition ${
                        smoothingMode === m.value
                          ? 'bg-keycap text-chalk'
                          : 'text-muted-ink hover:text-chalk'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTool === 'timing' && (
            <>
              <div className="flex w-full items-center justify-between gap-1.5 min-[720px]:w-auto">
                {toolSelectEl}

                <div className="flex items-center gap-1">
                  {[8, 12, 15, 24].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onUpdateProject({ fps: preset })}
                      className={`rounded-full px-2 py-1 font-mono text-[11px] font-semibold transition ${
                        project.fps === preset
                          ? 'bg-brick text-white'
                          : 'bg-mat text-muted-ink hover:text-chalk'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <input
                  type="range"
                  min={1}
                  max={30}
                  value={project.fps}
                  onChange={(e) => onUpdateProject({ fps: Number(e.target.value) })}
                  aria-label="Frames per second"
                  className="range-brick w-[60px] cursor-pointer min-[720px]:w-[76px]"
                />
              </div>

              <span className="hidden h-[18px] w-px bg-hairline min-[720px]:block" />

              <div className="flex w-full items-center justify-center gap-0.5 rounded-full border border-white/5 bg-mat p-[3px] min-[720px]:w-auto">
                {ASPECT_OPTIONS.map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => onUpdateProject({ aspectRatio: ar })}
                    className={`rounded-full px-2 py-1 font-mono text-[11px] whitespace-nowrap transition ${
                      project.aspectRatio === ar
                        ? 'bg-keycap font-semibold text-chalk'
                        : 'text-muted-ink hover:text-chalk'
                    }`}
                  >
                    {ar}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Slim Bottom Scrub Strip with inline round Play button (Option B) */}
      <Filmstrip
        frames={frames}
        activeIndex={activeIndex}
        isPlaying={isPlaying}
        onTogglePlay={() => setIsPlaying((p) => !p)}
        onSelect={(idx) => {
          setIsPlaying(false);
          onSelectFrame(idx);
        }}
        onImportClick={onImportClick}
        onMove={onMoveFrame}
        onDuplicate={onDuplicateFrame}
        onDelete={onDeleteFrame}
        onChangeHold={onChangeHold}
        onClearMask={handleClearFrameMask}
        onUseAsCleanPlate={onUseFrameAsCleanPlate}
        onAutoBrewCleanPlate={onAutoBrewCleanPlate}
      />
    </div>
  );
}
