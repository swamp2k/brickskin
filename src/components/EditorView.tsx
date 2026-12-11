import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Gauge,
  ImagePlus,
  Layers,
  Loader2,
  Move,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AspectRatioOption,
  FrameRecord,
  FrameTransform,
  OnionBlendMode,
  OnionConfig,
  ProjectRecord,
} from '../types';
import { DEFAULT_TRANSFORM } from '../types';
import { FrameBitmapCache } from '../engine/bitmapCache';
import {
  composeFrameToCanvas,
  computeCanvasSize,
  computeTotalDurationSec,
  expandTimeline,
} from '../engine/compositor';
import { Filmstrip } from './Filmstrip';

type ToolTab = 'onion' | 'align' | 'smooth' | 'timing';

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
  { value: 'source-over', label: 'Normal' },
  { value: 'screen', label: 'Screen' },
  { value: 'difference', label: 'Diff' },
  { value: 'multiply', label: 'Multiply' },
];

const ASPECT_OPTIONS: AspectRatioOption[] = ['auto', '16:9', '9:16', '4:3', '1:1'];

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

  const [activeTool, setActiveTool] = useState<ToolTab | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [nudgeStep, setNudgeStep] = useState<1 | 5>(1);
  const [renderTick, setRenderTick] = useState(0);
  const [appliedToast, setAppliedToast] = useState(false);

  // Drag-to-align state on canvas
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  const activeFrame = frames[activeIndex];
  const slots = useMemo(() => expandTimeline(frames), [frames]);
  const totalDuration = useMemo(
    () => computeTotalDurationSec(frames, project.fps),
    [frames, project.fps],
  );

  const canvasSize = useMemo(
    () => computeCanvasSize(frames, project.aspectRatio, 1080),
    [frames, project.aspectRatio],
  );

  // Clean up bitmap cache on unmount
  useEffect(() => {
    const cache = cacheRef.current;
    return () => cache?.clear();
  }, []);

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

  // Draw composite frame to canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const cache = cacheRef.current;
    if (!canvas || !cache) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== canvasSize.width || canvas.height !== canvasSize.height) {
      canvas.width = canvasSize.width;
      canvas.height = canvasSize.height;
    }

    composeFrameToCanvas(ctx, canvasSize.width, canvasSize.height, {
      frames,
      activeIndex,
      getBitmap: (f) => cache.getSync(f.id),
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
    canvasSize,
    project.onion,
    project.aspectRatio,
    project.bakeOnion,
    project.deflickerStrength,
    isPlaying,
    renderTick,
  ]);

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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'align' || !activeFrame || isPlaying) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origDx: activeFrame.transform.dx,
      origDy: activeFrame.transform.dy,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current || !activeFrame || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    // Map screen drag pixels to logical 1080-based offset units
    const scaleFactor = 1080 / rect.width;
    const dx = Math.round(dragRef.current.origDx + (e.clientX - dragRef.current.startX) * scaleFactor);
    const dy = Math.round(dragRef.current.origDy + (e.clientY - dragRef.current.startY) * scaleFactor);
    onUpdateFrameTransform(activeFrame.id, {
      ...activeFrame.transform,
      dx,
      dy,
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const toggleTool = (id: ToolTab) => {
    setIsPlaying(false);
    setActiveTool((cur) => (cur === id ? null : id));
  };

  const hasTransform = Boolean(
    activeFrame &&
      (activeFrame.transform.dx !== 0 ||
        activeFrame.transform.dy !== 0 ||
        activeFrame.transform.rotation !== 0 ||
        activeFrame.transform.scale !== 1),
  );
  const hasDeflicker = Boolean(
    activeFrame &&
      activeFrame.exposureGain !== undefined &&
      activeFrame.exposureGain !== 1,
  );

  if (frames.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-mat px-6 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-hairline bg-slate-abs text-stud">
          <Layers className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight text-chalk">
          Start your brick-film
        </h2>
        <p className="mt-2 max-w-[260px] text-sm leading-relaxed text-muted-ink">
          Bring in a batch of photos or open the live camera with onion-skinning.
        </p>

        {isImporting && importProgress && (
          <div className="mt-5 rounded-xl border border-stud/40 bg-stud/10 px-4 py-2 text-xs font-medium text-stud">
            {importProgress}
          </div>
        )}

        <div className="mt-7 flex w-full max-w-xs flex-col gap-3">
          <button
            type="button"
            disabled={isImporting}
            onClick={onImportClick}
            className="flex items-center justify-center gap-2 rounded-xl bg-stud px-5 py-3.5 text-sm font-semibold text-mat transition active:scale-[0.98] disabled:opacity-50"
          >
            <ImagePlus className="h-5 w-5" />
            Import photos
          </button>
          <button
            type="button"
            onClick={onGoCapture}
            className="flex items-center justify-center gap-2 rounded-xl border border-hairline bg-slate-abs px-5 py-3.5 text-sm font-semibold text-chalk transition hover:bg-keycap active:scale-[0.98]"
          >
            <Camera className="h-5 w-5 text-brick" />
            Open live camera
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-mat">
      {/* Stage Canvas — takes the lion's share of portrait height */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-mat px-2 pt-2 pb-16">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`max-h-full max-w-full rounded-lg object-contain shadow-2xl ring-1 ring-white/5 ${
            activeTool === 'align' && !isPlaying
              ? 'cursor-grab touch-none active:cursor-grabbing'
              : ''
          }`}
        />

        {/* Quiet top-left readout */}
        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-1.5 rounded-lg bg-mat/80 px-2.5 py-1 font-mono text-[11px] tabular-nums text-chalk/90 ring-1 ring-white/10 backdrop-blur-xs">
          <span>{project.fps} fps</span>
          <span className="text-muted-ink/60">/</span>
          <span>{totalDuration.toFixed(1)}s</span>
          <span className="text-muted-ink/60">/</span>
          <span className="text-muted-ink">
            {activeIndex + 1}/{frames.length}
          </span>
        </div>

        {/* Align drag hint */}
        {activeTool === 'align' && !isPlaying && (
          <div className="pointer-events-none absolute top-3 right-3 rounded-lg bg-reg/20 px-2.5 py-1 text-[11px] font-medium text-chalk ring-1 ring-reg/50 backdrop-blur-xs">
            Drag stage to nudge
          </div>
        )}

        {/* Processing / Import status toast */}
        {(processingStatus || (isImporting && importProgress)) && (
          <div className="pointer-events-none absolute top-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-hairline bg-slate-abs/95 px-3.5 py-1.5 text-xs font-medium text-chalk shadow-xl backdrop-blur-md">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-stud" />
            <span className="whitespace-nowrap">
              {processingStatus ?? importProgress}
            </span>
          </div>
        )}

        {/* Floating Transport Pill — sits cleanly at bottom of stage */}
        {!activeTool && (
          <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-hairline bg-slate-abs/90 p-1.5 shadow-xl backdrop-blur-md">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onSelectFrame(Math.max(0, activeIndex - 1));
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-keycap text-chalk transition hover:bg-keycap-hover active:scale-95"
              aria-label="Previous frame"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className={`flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold transition active:scale-95 ${
                isPlaying
                  ? 'bg-chalk text-mat'
                  : 'bg-brick text-chalk shadow-md shadow-brick/30'
              }`}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onSelectFrame(Math.min(frames.length - 1, activeIndex + 1));
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-keycap text-chalk transition hover:bg-keycap-hover active:scale-95"
              aria-label="Next frame"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* On-Demand Slide-Up Tool Sheet — overlays bottom of stage without shrinking it */}
        {activeTool && (
          <div className="absolute inset-x-2.5 bottom-2 z-20 rounded-2xl border border-hairline bg-slate-abs/95 p-3.5 text-xs shadow-2xl backdrop-blur-md">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-chalk">
                {activeTool === 'onion' && 'Onion skin'}
                {activeTool === 'align' && 'Frame alignment'}
                {activeTool === 'smooth' && 'Auto-smooth'}
                {activeTool === 'timing' && 'Playback & aspect'}
              </span>
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-keycap text-muted-ink hover:text-chalk active:scale-95"
                aria-label="Close tool panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activeTool === 'onion' && (
              <div className="space-y-3.5">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onUpdateOnion({ enabled: !project.onion.enabled })}
                    className={`rounded-xl px-3.5 py-2 font-semibold transition active:scale-95 ${
                      project.onion.enabled
                        ? 'bg-stud text-mat'
                        : 'bg-keycap text-muted-ink'
                    }`}
                  >
                    {project.onion.enabled ? 'On' : 'Off'}
                  </button>

                  <div className="flex flex-1 items-center gap-2.5">
                    <span className="text-muted-ink">Opacity</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(project.onion.opacity * 100)}
                      onChange={(e) =>
                        onUpdateOnion({ opacity: Number(e.target.value) / 100, enabled: true })
                      }
                      className="range-stud flex-1"
                    />
                    <span className="w-9 text-right font-mono tabular-nums text-chalk">
                      {Math.round(project.onion.opacity * 100)}%
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-ink">Ghosts</span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => onUpdateOnion({ prevCount: n, enabled: true })}
                        className={`h-8 w-8 rounded-lg font-mono font-semibold transition active:scale-95 ${
                          project.onion.prevCount === n
                            ? 'bg-stud text-mat'
                            : 'bg-keycap text-chalk'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    {BLEND_MODES.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => onUpdateOnion({ blendMode: m.value, enabled: true })}
                        className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                          project.onion.blendMode === m.value
                            ? 'bg-chalk text-mat'
                            : 'bg-keycap text-muted-ink hover:text-chalk'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTool === 'align' && activeFrame && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* D-pad */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => nudge({ dx: -nudgeStep })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-reg"
                      aria-label="Nudge left"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ dy: -nudgeStep })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-reg"
                      aria-label="Nudge up"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ dy: nudgeStep })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-reg"
                      aria-label="Nudge down"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ dx: nudgeStep })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-reg"
                      aria-label="Nudge right"
                    >
                      <ArrowRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setNudgeStep((s) => (s === 1 ? 5 : 1))}
                      className="ml-1 rounded-xl border border-hairline bg-mat px-2.5 py-2 font-mono text-reg"
                    >
                      {nudgeStep}px
                    </button>
                  </div>

                  {/* Rotate & Zoom */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => nudge({ rotation: -0.5 })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-keycap-hover"
                      aria-label="Rotate left"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ rotation: 0.5 })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-keycap-hover"
                      aria-label="Rotate right"
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ scale: -0.01 })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-keycap-hover"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge({ scale: 0.01 })}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-keycap text-chalk active:bg-keycap-hover"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                  <span className="font-mono tabular-nums text-muted-ink">
                    X:{activeFrame.transform.dx} Y:{activeFrame.transform.dy} /{' '}
                    {activeFrame.transform.rotation.toFixed(1)}° /{' '}
                    {Math.round(activeFrame.transform.scale * 100)}%
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateFrameTransform(activeFrame.id, { ...DEFAULT_TRANSFORM })
                      }
                      className="rounded-lg bg-keycap px-2.5 py-1.5 text-chalk"
                    >
                      Reset
                    </button>
                    {activeIndex < frames.length - 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyTransformToFollowing(activeIndex, activeFrame.transform);
                          setAppliedToast(true);
                          window.setTimeout(() => setAppliedToast(false), 1800);
                        }}
                        className="rounded-lg bg-reg px-2.5 py-1.5 font-medium text-chalk active:scale-95"
                      >
                        {appliedToast ? 'Applied' : 'Apply to following'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTool === 'smooth' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!!processingStatus || frames.length < 2}
                      onClick={onAutoStabilize}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-reg px-3 py-2.5 font-semibold text-chalk active:scale-95 disabled:opacity-40"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Stabilize
                    </button>
                    <button
                      type="button"
                      disabled={!!processingStatus}
                      onClick={onResetStabilize}
                      className="rounded-xl bg-keycap px-2.5 py-2.5 text-muted-ink hover:text-chalk"
                    >
                      Reset
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!!processingStatus || frames.length < 2}
                      onClick={onAutoDeflicker}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-keycap px-3 py-2.5 font-semibold text-chalk ring-1 ring-reg/50 active:scale-95 disabled:opacity-40"
                    >
                      <Sun className="h-3.5 w-3.5 text-reg" />
                      Deflicker
                    </button>
                    <button
                      type="button"
                      disabled={!!processingStatus}
                      onClick={onResetDeflicker}
                      className="rounded-xl bg-keycap px-2.5 py-2.5 text-muted-ink hover:text-chalk"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="text-muted-ink">Deflicker</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((project.deflickerStrength ?? 1) * 100)}
                    onChange={(e) =>
                      onUpdateProject({ deflickerStrength: Number(e.target.value) / 100 })
                    }
                    className="range-reg flex-1"
                  />
                  <span className="w-9 text-right font-mono tabular-nums text-chalk">
                    {Math.round((project.deflickerStrength ?? 1) * 100)}%
                  </span>
                  {hasDeflicker && activeFrame?.exposureGain !== undefined && (
                    <span className="rounded bg-reg/20 px-1.5 py-0.5 font-mono text-[10px] text-chalk">
                      {activeFrame.exposureGain > 1 ? '+' : ''}
                      {Math.round((activeFrame.exposureGain - 1) * 100)}%
                    </span>
                  )}
                </div>
              </div>
            )}

            {activeTool === 'timing' && (
              <div className="space-y-3.5">
                <div className="flex items-center gap-3">
                  <span className="text-muted-ink">Speed</span>
                  <input
                    type="range"
                    min={1}
                    max={30}
                    value={project.fps}
                    onChange={(e) => onUpdateProject({ fps: Number(e.target.value) })}
                    className="flex-1"
                  />
                  <span className="w-12 text-right font-mono font-semibold tabular-nums text-chalk">
                    {project.fps} fps
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {[8, 12, 15, 24].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onUpdateProject({ fps: preset })}
                        className={`rounded-lg px-2.5 py-1.5 font-mono transition ${
                          project.fps === preset
                            ? 'bg-chalk font-semibold text-mat'
                            : 'bg-keycap text-muted-ink hover:text-chalk'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    {ASPECT_OPTIONS.map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() => onUpdateProject({ aspectRatio: ar })}
                        className={`rounded-lg px-2 py-1.5 font-mono transition ${
                          project.aspectRatio === ar
                            ? 'bg-chalk font-semibold text-mat'
                            : 'bg-keycap text-muted-ink hover:text-chalk'
                        }`}
                      >
                        {ar}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Filmstrip Rail */}
      <Filmstrip
        frames={frames}
        activeIndex={activeIndex}
        onSelect={(idx) => {
          setIsPlaying(false);
          onSelectFrame(idx);
        }}
        onImportClick={onImportClick}
        onMove={onMoveFrame}
        onDuplicate={onDuplicateFrame}
        onDelete={onDeleteFrame}
        onChangeHold={onChangeHold}
      />

      {/* Bottom Thumb Tool Dock */}
      <div className="safe-bottom grid shrink-0 grid-cols-4 gap-1.5 border-t border-hairline bg-slate-abs px-2.5 pt-2 pb-2">
        {(
          [
            {
              id: 'onion',
              label: 'Onion',
              Icon: Layers,
              dotClass: project.onion.enabled ? 'bg-stud' : '',
            },
            {
              id: 'align',
              label: 'Align',
              Icon: Move,
              dotClass: hasTransform ? 'bg-reg' : '',
            },
            {
              id: 'smooth',
              label: 'Smooth',
              Icon: Sparkles,
              dotClass: hasDeflicker ? 'bg-reg' : '',
            },
            {
              id: 'timing',
              label: `${project.fps} fps`,
              Icon: Gauge,
              dotClass: '',
            },
          ] as const
        ).map(({ id, label, Icon, dotClass }) => {
          const isOpen = activeTool === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => toggleTool(id)}
              className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition active:scale-95 ${
                isOpen
                  ? 'bg-chalk text-mat'
                  : 'bg-keycap/80 text-chalk/85 hover:bg-keycap'
              }`}
            >
              {dotClass && !isOpen && (
                <span
                  className={`absolute top-1.5 right-2 h-1.5 w-1.5 rounded-full ${dotClass}`}
                />
              )}
              <Icon className="h-4 w-4" />
              <span className="leading-none">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
