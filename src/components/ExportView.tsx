import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Layers,
  Loader2,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AspectRatioOption,
  FrameRecord,
  ProjectRecord,
  SmoothingMode,
} from '../types';
import { FrameBitmapCache } from '../engine/bitmapCache';
import {
  composeFrameToCanvas,
  computeCanvasSize,
  computeTotalDurationSec,
  expandTimeline,
} from '../engine/compositor';
import { exportStopMotionVideo, type ExportResult } from '../engine/exporter';

interface ExportViewProps {
  project: ProjectRecord;
  frames: FrameRecord[];
  activeIndex: number;
  onUpdateProject: (patch: Partial<ProjectRecord>) => void;
}

const ASPECT_OPTIONS: AspectRatioOption[] = ['auto', '16:9', '9:16', '4:3', '1:1'];

const SMOOTH_OPTIONS: Array<{ value: SmoothingMode; label: string; hint: string }> = [
  { value: 'off', label: 'Off (1x)', hint: 'Crisp original stop-motion frames' },
  { value: 'blend-2x', label: '2x Blend', hint: 'Fast cross-fade motion blur (2x FPS)' },
  { value: 'flow-2x', label: '2x Optical Flow', hint: 'Synthesizes warped midpoint frames (2x FPS)' },
];

export function ExportView({
  project,
  frames,
  activeIndex,
  onUpdateProject,
}: ExportViewProps) {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [resolution, setResolution] = useState<'720p' | '1080p'>('1080p');
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0, status: '' });
  const [result, setResult] = useState<ExportResult | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const maxEdge = resolution === '1080p' ? 1920 : 1280;
  const outputSize = useMemo(
    () => computeCanvasSize(frames, project.aspectRatio, maxEdge),
    [frames, project.aspectRatio, maxEdge],
  );
  const slots = useMemo(() => expandTimeline(frames), [frames]);
  const smoothingMode: SmoothingMode = project.smoothingMode ?? 'off';
  const is2x = smoothingMode !== 'off';
  const outputFps = is2x ? Math.min(60, project.fps * 2) : project.fps;
  const outputFrameCount = is2x ? slots.length * 2 : slots.length;
  const durationSec = useMemo(
    () => computeTotalDurationSec(frames, project.fps),
    [frames, project.fps],
  );

  // Clean up rendered video URL
  useEffect(() => {
    if (!result) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(result.blob);
    setVideoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  // Render a still preview of what the exported frame looks like (with/without baked onion)
  useEffect(() => {
    if (frames.length === 0 || !previewCanvasRef.current) return;
    let cancelled = false;
    const cache = new FrameBitmapCache(10);

    const drawPreview = async () => {
      const idx = Math.min(frames.length - 1, Math.max(0, activeIndex));
      const start = Math.max(0, idx - (project.bakeOnion ? project.onion.prevCount : 0));
      for (let i = start; i <= idx; i++) {
        await cache.load(frames[i]);
        if (cancelled) return;
      }
      await cache.loadMask(frames[idx]);
      if (cancelled) return;

      const cleanPlateBitmap = project.cleanPlateBlob
        ? await createImageBitmap(project.cleanPlateBlob)
        : null;
      if (cancelled) {
        cleanPlateBitmap?.close();
        return;
      }

      try {
        const canvas = previewCanvasRef.current;
        if (!canvas) return;
        const previewSize = computeCanvasSize(frames, project.aspectRatio, 720);
        canvas.width = previewSize.width;
        canvas.height = previewSize.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        composeFrameToCanvas(ctx, previewSize.width, previewSize.height, {
          frames,
          activeIndex: idx,
          getBitmap: (f) => cache.getSync(f.id),
          getMask: (f) => cache.getMaskSync(f.id, f.maskBlob),
          maskFillMode: project.maskFillMode ?? 'chroma-green',
          maskInvert: Boolean(project.maskInvert),
          cleanPlateBitmap,
          onion: project.bakeOnion
            ? { ...project.onion, enabled: true, nextCount: 0 }
            : { ...project.onion, enabled: false },
          forExport: true,
          fit: project.aspectRatio === 'auto' ? 'contain' : 'cover',
          deflickerStrength: project.deflickerStrength ?? 1,
        });
      } finally {
        cleanPlateBitmap?.close();
      }
    };

    drawPreview().finally(() => cache.clear());
    return () => {
      cancelled = true;
    };
  }, [
    frames,
    activeIndex,
    project.aspectRatio,
    project.bakeOnion,
    project.onion,
    project.deflickerStrength,
    project.maskFillMode,
    project.maskInvert,
    project.cleanPlateBlob,
  ]);

  const handleRender = async () => {
    setError(null);
    setResult(null);
    setRendering(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportStopMotionVideo({
        frames,
        fps: project.fps,
        maxEdge,
        aspectRatio: project.aspectRatio,
        onion: project.onion,
        bakeOnion: project.bakeOnion,
        smoothingMode,
        deflickerStrength: project.deflickerStrength ?? 1,
        maskFillMode: project.maskFillMode ?? 'chroma-green',
        maskInvert: Boolean(project.maskInvert),
        cleanPlateBlob: project.cleanPlateBlob,
        signal: controller.signal,
        onProgress: (completed, total, status) => {
          setProgress({ completed, total, status });
        },
      });
      setResult(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Export cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setRendering(false);
      abortRef.current = null;
    }
  };

  const safeFilename = `${project.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'brickskin-video'}.${result?.extension ?? 'mp4'}`;

  const handleDownload = () => {
    if (!videoUrl) return;
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = safeFilename;
    a.click();
  };

  const handleShare = async () => {
    if (!result) return;
    const file = new File([result.blob], safeFilename, { type: result.mimeType });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: project.name,
        });
        return;
      } catch {
        // User cancelled share sheet
        return;
      }
    }
    handleDownload();
  };

  if (frames.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-mat px-6 text-center text-muted-ink">
        <Film className="mb-3 h-10 w-10 text-keycap-hover" />
        <p className="text-sm font-semibold text-chalk">No frames to export yet</p>
        <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-muted-ink">
          Import photos or capture shots first, then come back here to render your MP4.
        </p>
      </div>
    );
  }

  const pct =
    progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="safe-bottom flex-1 overflow-y-auto bg-mat px-4 py-4">
      <div className="mx-auto max-w-lg space-y-4 pb-6">
        {/* Preview or Rendered Video */}
        <div className="overflow-hidden rounded-2xl border border-hairline bg-black">
          {videoUrl && result ? (
            <video
              src={videoUrl}
              controls
              playsInline
              loop
              className="max-h-64 w-full object-contain"
            />
          ) : (
            <div className="relative flex h-52 items-center justify-center">
              <canvas
                ref={previewCanvasRef}
                className="max-h-full max-w-full object-contain"
              />
              <span className="absolute bottom-2 left-2 rounded-lg bg-mat/85 px-2 py-0.5 font-mono text-[11px] tabular-nums text-chalk ring-1 ring-white/10">
                {outputSize.width}×{outputSize.height} / {is2x ? `${project.fps}→${outputFps}` : project.fps} fps
              </span>
              {project.bakeOnion && (
                <span className="absolute top-2 right-2 rounded-lg bg-stud px-2 py-0.5 text-[11px] font-semibold text-mat">
                  Onion trails baked
                </span>
              )}
            </div>
          )}
        </div>

        {/* Summary metrics */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-hairline bg-slate-abs p-2.5">
            <div className="text-[11px] text-muted-ink">Photos</div>
            <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-chalk">
              {frames.length}
            </div>
          </div>
          <div className="rounded-xl border border-hairline bg-slate-abs p-2.5">
            <div className="text-[11px] text-muted-ink">Output frames</div>
            <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-chalk">
              {outputFrameCount}
            </div>
          </div>
          <div className="rounded-xl border border-hairline bg-slate-abs p-2.5">
            <div className="text-[11px] text-muted-ink">Duration</div>
            <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-stud">
              {durationSec.toFixed(1)}s
            </div>
          </div>
        </div>

        {/* Motion Smoothing (2x Blend / 2x Optical Flow) */}
        <div className="space-y-2.5 rounded-2xl border border-hairline bg-slate-abs p-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-chalk">
            <Sparkles className="h-4 w-4 text-reg" />
            <span>Motion smoothing</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {SMOOTH_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdateProject({ smoothingMode: opt.value })}
                className={`rounded-xl px-2 py-2.5 text-xs font-semibold transition ${
                  smoothingMode === opt.value
                    ? 'bg-reg text-chalk'
                    : 'bg-keycap text-muted-ink hover:text-chalk'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-ink">
            {SMOOTH_OPTIONS.find((o) => o.value === smoothingMode)?.hint}
          </p>
        </div>

        {/* Bake Onion-Skin Trails Toggle */}
        <button
          type="button"
          onClick={() => onUpdateProject({ bakeOnion: !project.bakeOnion })}
          className={`flex w-full items-center justify-between rounded-2xl border p-3.5 text-left transition ${
            project.bakeOnion
              ? 'border-stud/60 bg-stud/10'
              : 'border-hairline bg-slate-abs'
          }`}
        >
          <div className="flex items-start gap-3">
            <Layers
              className={`mt-0.5 h-5 w-5 ${
                project.bakeOnion ? 'text-stud' : 'text-muted-ink'
              }`}
            />
            <div>
              <div className="text-sm font-semibold text-chalk">
                Bake onion-skin trails
              </div>
              <div className="text-xs text-muted-ink">
                {project.bakeOnion
                  ? `${project.onion.prevCount} ghosts / ${Math.round(
                      project.onion.opacity * 100,
                    )}% opacity / ${project.onion.blendMode}`
                  : 'Off — export clean stop-motion frames'}
              </div>
            </div>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              project.bakeOnion
                ? 'bg-stud text-mat'
                : 'bg-keycap text-muted-ink'
            }`}
          >
            {project.bakeOnion ? 'On' : 'Off'}
          </span>
        </button>

        {/* Export Settings */}
        <div className="space-y-3.5 rounded-2xl border border-hairline bg-slate-abs p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-ink">Resolution</span>
            <div className="flex gap-1.5">
              {(['720p', '1080p'] as const).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => setResolution(res)}
                  className={`rounded-lg px-3 py-1.5 font-mono font-semibold transition ${
                    resolution === res
                      ? 'bg-chalk text-mat'
                      : 'bg-keycap text-muted-ink hover:text-chalk'
                  }`}
                >
                  {res}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-ink">Frame rate</span>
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

          <div className="flex items-center justify-between">
            <span className="text-muted-ink">Aspect</span>
            <div className="flex gap-1">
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

        {/* Error */}
        {error && (
          <div className="rounded-xl border border-brick/50 bg-brick/10 px-3.5 py-2.5 text-xs text-chalk">
            {error}
          </div>
        )}

        {/* Render Action / Progress */}
        {rendering ? (
          <div className="space-y-2.5 rounded-2xl border border-hairline bg-slate-abs p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-medium text-chalk">
                <Loader2 className="h-4 w-4 animate-spin text-stud" />
                {progress.status || 'Preparing…'}
              </span>
              <span className="font-mono tabular-nums text-muted-ink">{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-keycap">
              <div
                className="h-full bg-brick transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="mt-1 flex w-full items-center justify-center gap-1 rounded-xl bg-keycap py-2 text-xs font-medium text-chalk"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleRender()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brick py-3.5 text-sm font-semibold text-chalk shadow-lg shadow-brick/25 transition active:scale-[0.98]"
          >
            <Film className="h-5 w-5" />
            {result ? 'Render again' : 'Render MP4 video'}
          </button>
        )}

        {/* Save / Share buttons once rendered */}
        {result && videoUrl && !rendering && (
          <div className="space-y-2.5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                Ready ({(result.blob.size / (1024 * 1024)).toFixed(2)} MB /{' '}
                {result.extension.toUpperCase()})
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleShare()}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2.5 text-xs font-semibold text-mat active:scale-95"
              >
                <Share2 className="h-4 w-4" />
                Save / Share
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-keycap py-2.5 text-xs font-semibold text-chalk active:scale-95"
              >
                <Download className="h-4 w-4" />
                Download
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
