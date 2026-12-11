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

  const [toolTab, setToolTab] = useState<ToolTab>('onion');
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
    if (toolTab !== 'align' || !activeFrame || isPlaying) return;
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

  if (frames.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
          <Layers className="h-8 w-8" />
        </div>
        <h2 className="text-lg font-semibold text-zinc-100">Ready for your Lego shoot</h2>
        <p className="mt-1.5 max-w-xs text-sm text-zinc-400">
          Import a batch of photos from your camera roll or jump straight into live onion-skin capture.
        </p>

        {isImporting && importProgress && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-300">
            {importProgress}
          </div>
        )}

        <div className="mt-6 flex w-full max-w-xs flex-col gap-3">
          <button
            type="button"
            disabled={isImporting}
            onClick={onImportClick}
            className="flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 active:scale-98 disabled:opacity-50"
          >
            <ImagePlus className="h-5 w-5" />
            Import Photos
          </button>
          <button
            type="button"
            onClick={onGoCapture}
            className="flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-3.5 text-sm font-semibold text-zinc-100 active:scale-98"
          >
            <Camera className="h-5 w-5 text-amber-400" />
            Open Live Camera
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Stage Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black p-2">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`max-h-full max-w-full rounded-lg object-contain shadow-2xl ${
            toolTab === 'align' && !isPlaying ? 'cursor-grab touch-none active:cursor-grabbing' : ''
          }`}
        />

        {/* Top-left info pill */}
        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-mono text-zinc-200 backdrop-blur-xs">
          <span>{project.fps} fps</span>
          <span className="text-zinc-500">·</span>
          <span>{totalDuration.toFixed(1)}s</span>
          {project.onion.enabled && !isPlaying && (
            <>
              <span className="text-zinc-500">·</span>
              <span className="text-amber-400">
                Onion {Math.round(project.onion.opacity * 100)}%
              </span>
            </>
          )}
        </div>

        {/* Align drag hint */}
        {toolTab === 'align' && !isPlaying && (
          <div className="pointer-events-none absolute top-3 right-3 rounded-full bg-sky-500/20 border border-sky-400/40 px-2.5 py-1 text-[11px] font-medium text-sky-300 backdrop-blur-xs">
            Drag photo to align
          </div>
        )}

        {isImporting && importProgress && (
          <div className="absolute inset-x-4 bottom-3 rounded-xl bg-zinc-900/95 border border-amber-500/50 px-3 py-2 text-center text-xs font-medium text-amber-300">
            {importProgress}
          </div>
        )}
      </div>

      {/* Transport + Tool Tabs */}
      <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-950 px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              onSelectFrame(Math.max(0, activeIndex - 1));
            }}
            className="rounded-lg bg-zinc-900 p-2 text-zinc-300 active:bg-zinc-800"
            aria-label="Previous frame"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-zinc-950 active:scale-95"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              onSelectFrame(Math.min(frames.length - 1, activeIndex + 1));
            }}
            className="rounded-lg bg-zinc-900 p-2 text-zinc-300 active:bg-zinc-800"
            aria-label="Next frame"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center rounded-lg bg-zinc-900 p-0.5 text-xs">
          {(
            [
              { id: 'onion', label: 'Onion', Icon: Layers },
              { id: 'align', label: 'Align', Icon: Move },
              { id: 'smooth', label: 'Smooth', Icon: Sparkles },
              { id: 'timing', label: 'Timing', Icon: Gauge },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setToolTab(id)}
              className={`flex items-center gap-1 rounded-md px-2 py-1.5 font-medium transition ${
                toolTab === id
                  ? 'bg-zinc-800 text-amber-400'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tool Panel */}
      <div className="border-t border-zinc-800/80 bg-zinc-900/60 px-3 py-2.5 text-xs">
        {toolTab === 'onion' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onUpdateOnion({ enabled: !project.onion.enabled })}
                className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                  project.onion.enabled
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                Onion {project.onion.enabled ? 'ON' : 'OFF'}
              </button>

              <div className="flex flex-1 items-center gap-2">
                <span className="text-zinc-400">Opacity</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(project.onion.opacity * 100)}
                  onChange={(e) =>
                    onUpdateOnion({ opacity: Number(e.target.value) / 100, enabled: true })
                  }
                  className="flex-1"
                />
                <span className="w-9 text-right font-mono text-zinc-200">
                  {Math.round(project.onion.opacity * 100)}%
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <span className="mr-1 text-zinc-400">Ghosts:</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onUpdateOnion({ prevCount: n, enabled: true })}
                    className={`h-7 w-7 rounded-md font-mono font-semibold ${
                      project.onion.prevCount === n
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-zinc-800 text-zinc-300'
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
                    className={`rounded-md px-2 py-1 font-medium ${
                      project.onion.blendMode === m.value
                        ? 'bg-zinc-700 text-amber-300'
                        : 'bg-zinc-800/80 text-zinc-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {toolTab === 'align' && activeFrame && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* D-pad */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => nudge({ dx: -nudgeStep })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-amber-500 active:text-zinc-950"
                  aria-label="Nudge left"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ dy: -nudgeStep })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-amber-500 active:text-zinc-950"
                  aria-label="Nudge up"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ dy: nudgeStep })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-amber-500 active:text-zinc-950"
                  aria-label="Nudge down"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ dx: nudgeStep })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-amber-500 active:text-zinc-950"
                  aria-label="Nudge right"
                >
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setNudgeStep((s) => (s === 1 ? 5 : 1))}
                  className="ml-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-amber-400"
                >
                  {nudgeStep}px
                </button>
              </div>

              {/* Rotate & Zoom */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => nudge({ rotation: -0.5 })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-zinc-700"
                  aria-label="Rotate left"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ rotation: 0.5 })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-zinc-700"
                  aria-label="Rotate right"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ scale: -0.01 })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-zinc-700"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudge({ scale: 0.01 })}
                  className="rounded-lg bg-zinc-800 p-2 text-zinc-200 active:bg-zinc-700"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-mono text-zinc-400">
                X:{activeFrame.transform.dx} Y:{activeFrame.transform.dy} ·{' '}
                {activeFrame.transform.rotation.toFixed(1)}° ·{' '}
                {Math.round(activeFrame.transform.scale * 100)}%
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateFrameTransform(activeFrame.id, { ...DEFAULT_TRANSFORM })
                  }
                  className="rounded-md bg-zinc-800 px-2 py-1 text-zinc-300"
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
                    className="rounded-md bg-sky-500/20 border border-sky-500/40 px-2 py-1 font-medium text-sky-300 active:scale-95"
                  >
                    {appliedToast ? 'Applied!' : 'Apply to following'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {toolTab === 'smooth' && (
          <div className="space-y-2.5">
            {processingStatus && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{processingStatus}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!!processingStatus || frames.length < 2}
                  onClick={onAutoStabilize}
                  className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-zinc-950 active:scale-95 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Auto-Stabilize
                </button>
                <button
                  type="button"
                  disabled={!!processingStatus}
                  onClick={onResetStabilize}
                  className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-zinc-300 active:bg-zinc-700"
                >
                  Reset
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!!processingStatus || frames.length < 2}
                  onClick={onAutoDeflicker}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 px-3 py-1.5 font-semibold text-sky-300 active:scale-95 disabled:opacity-40"
                >
                  <Sun className="h-3.5 w-3.5" />
                  Auto-Deflicker
                </button>
                <button
                  type="button"
                  disabled={!!processingStatus}
                  onClick={onResetDeflicker}
                  className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-zinc-300 active:bg-zinc-700"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-zinc-400">Deflicker</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round((project.deflickerStrength ?? 1) * 100)}
                onChange={(e) =>
                  onUpdateProject({ deflickerStrength: Number(e.target.value) / 100 })
                }
                className="flex-1"
              />
              <span className="w-9 text-right font-mono text-zinc-200">
                {Math.round((project.deflickerStrength ?? 1) * 100)}%
              </span>
              {activeFrame && activeFrame.exposureGain !== undefined && activeFrame.exposureGain !== 1 && (
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                  {activeFrame.exposureGain > 1 ? '+' : ''}
                  {Math.round((activeFrame.exposureGain - 1) * 100)}%
                </span>
              )}
            </div>
          </div>
        )}

        {toolTab === 'timing' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="w-8 text-zinc-400">FPS</span>
              <input
                type="range"
                min={1}
                max={30}
                value={project.fps}
                onChange={(e) => onUpdateProject({ fps: Number(e.target.value) })}
                className="flex-1"
              />
              <span className="w-12 text-right font-mono font-semibold text-amber-400">
                {project.fps} fps
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {[8, 12, 15, 24].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onUpdateProject({ fps: preset })}
                    className={`rounded-md px-2 py-1 font-mono ${
                      project.fps === preset
                        ? 'bg-amber-500 font-bold text-zinc-950'
                        : 'bg-zinc-800 text-zinc-300'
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
                    className={`rounded-md px-2 py-1 font-mono ${
                      project.aspectRatio === ar
                        ? 'bg-zinc-700 text-amber-300'
                        : 'bg-zinc-800/80 text-zinc-400'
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

      {/* Filmstrip */}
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
    </div>
  );
}
