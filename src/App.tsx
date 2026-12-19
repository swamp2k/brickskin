import { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import {
  DEFAULT_TRANSFORM,
  type AppMode,
  type FrameRecord,
  type FrameTransform,
  type OnionConfig,
  type ProjectRecord,
} from './types';
import {
  addFrames,
  bulkUpdateExposureGains,
  bulkUpdateMasks,
  bulkUpdateTransforms,
  createProject,
  deleteFrame,
  deleteProject,
  duplicateFrame,
  getProjectFrames,
  listProjects,
  reorderFrames,
  updateFrame,
  updateProject,
} from './db/storage';
import {
  ingestImageFile,
  ingestVideoFile,
  isVideoFile,
  sortFilesNaturally,
  type IngestedFrame,
} from './engine/imageIngest';
import { computeCanvasSize } from './engine/compositor';
import { brewMedianCleanPlate, renderFrameAsCleanPlate } from './engine/cleanPlate';
import {
  generateChromaKeyMaskBlob,
  generateDifferenceMaskBlob,
  renderCleanPlateRgba,
  type RgbColor,
} from './engine/autoMask';
import { analyzeStabilization } from './engine/stabilize';
import { analyzeDeflicker } from './engine/deflicker';
import { EditorView } from './components/EditorView';
import { CaptureView } from './components/CaptureView';
import { ExportView } from './components/ExportView';
import { ProjectDrawer } from './components/ProjectDrawer';

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [frames, setFrames] = useState<FrameRecord[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mode, setMode] = useState<AppMode>('editor');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [processingStatus, setProcessingStatus] = useState<string | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  // Boot: load projects or create default project
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      let existing = await listProjects();
      if (existing.length === 0) {
        const first = await createProject('Lego Shoot 1');
        existing = [first];
      }
      if (cancelled) return;
      setProjects(existing);
      setActiveProjectId(existing[0].id);
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load frames whenever active project changes
  useEffect(() => {
    if (!activeProjectId) return;
    let cancelled = false;
    getProjectFrames(activeProjectId).then((loaded) => {
      if (cancelled) return;
      setFrames(loaded);
      setActiveIndex(loaded.length > 0 ? loaded.length - 1 : 0);
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  const refreshProjects = useCallback(async () => {
    const updated = await listProjects();
    setProjects(updated);
  }, []);

  const handleUpdateProject = useCallback(
    async (patch: Partial<ProjectRecord>) => {
      if (!activeProjectId) return;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId ? { ...p, ...patch, updatedAt: Date.now() } : p,
        ),
      );
      await updateProject(activeProjectId, patch);
    },
    [activeProjectId],
  );

  const handleUpdateOnion = useCallback(
    (patch: Partial<OnionConfig>) => {
      if (!activeProject) return;
      void handleUpdateProject({
        onion: { ...activeProject.onion, ...patch },
      });
    },
    [activeProject, handleUpdateProject],
  );

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !activeProjectId) return;
    const files = sortFilesNaturally(
      Array.from(fileList).filter(
        (f) => f.type.startsWith('image/') || isVideoFile(f) || !f.type,
      ),
    );
    if (files.length === 0) return;

    setIsImporting(true);
    const ingested: IngestedFrame[] = [];
    const targetFps = activeProject?.fps ?? 12;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          if (isVideoFile(file)) {
            setImportProgress(`Reading video ${file.name}…`);
            const extracted = await ingestVideoFile(file, {
              fps: targetFps,
              maxDimension: 1920,
              maxFrames: 300,
              onProgress: (done, total) =>
                setImportProgress(`Extracting frame ${done} of ${total}…`),
            });
            ingested.push(...extracted);
          } else {
            setImportProgress(`Importing photo ${i + 1} of ${files.length}…`);
            const item = await ingestImageFile(file, 1920, file.name);
            ingested.push(item);
          }
        } catch (err) {
          console.warn(`Skipped ${file.name}:`, err);
        }
      }
      if (ingested.length > 0) {
        const updated = await addFrames(activeProjectId, ingested);
        setFrames(updated);
        setActiveIndex(updated.length - 1);
        await refreshProjects();
      }
    } finally {
      setIsImporting(false);
      setImportProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCapturedFrame = useCallback(
    async (shot: IngestedFrame) => {
      if (!activeProjectId) return;
      const updated = await addFrames(activeProjectId, [shot]);
      setFrames(updated);
      setActiveIndex(updated.length - 1);
    },
    [activeProjectId],
  );

  const handleUndoLastCapture = useCallback(async () => {
    if (!activeProjectId || frames.length === 0) return;
    const last = frames[frames.length - 1];
    const updated = await deleteFrame(activeProjectId, last.id);
    setFrames(updated);
    setActiveIndex(Math.max(0, updated.length - 1));
  }, [activeProjectId, frames]);

  const handleUpdateFrameTransform = useCallback(
    (frameId: string, transform: FrameTransform) => {
      setFrames((prev) =>
        prev.map((f) => (f.id === frameId ? { ...f, transform } : f)),
      );
      void updateFrame(frameId, { transform });
    },
    [],
  );

  const handleApplyTransformToFollowing = useCallback(
    (fromIndex: number, transform: FrameTransform) => {
      const targetIds = frames.slice(fromIndex + 1).map((f) => f.id);
      if (targetIds.length === 0) return;
      setFrames((prev) =>
        prev.map((f, idx) =>
          idx > fromIndex ? { ...f, transform: { ...transform } } : f,
        ),
      );
      void bulkUpdateTransforms(
        targetIds.map((id) => ({ id, transform: { ...transform } })),
      );
    },
    [frames],
  );

  const handleMoveFrame = useCallback(
    async (from: number, to: number) => {
      if (!activeProjectId) return;
      const updated = await reorderFrames(activeProjectId, from, to);
      setFrames(updated);
      setActiveIndex(to);
    },
    [activeProjectId],
  );

  const handleDuplicateFrame = useCallback(
    async (index: number) => {
      if (!activeProjectId) return;
      const updated = await duplicateFrame(activeProjectId, index);
      setFrames(updated);
      setActiveIndex(Math.min(updated.length - 1, index + 1));
    },
    [activeProjectId],
  );

  const handleDeleteFrame = useCallback(
    async (frameId: string) => {
      if (!activeProjectId) return;
      const updated = await deleteFrame(activeProjectId, frameId);
      setFrames(updated);
      setActiveIndex((cur) => Math.max(0, Math.min(cur, updated.length - 1)));
    },
    [activeProjectId],
  );

  const handleChangeHold = useCallback((frameId: string, hold: number) => {
    setFrames((prev) => prev.map((f) => (f.id === frameId ? { ...f, hold } : f)));
    void updateFrame(frameId, { hold });
  }, []);

  const handleUpdateFrameMask = useCallback(
    (frameId: string, maskBlob: Blob | undefined) => {
      setFrames((prev) =>
        prev.map((f) => (f.id === frameId ? { ...f, maskBlob } : f)),
      );
      void updateFrame(frameId, { maskBlob });
    },
    [],
  );

  const handleCarryMaskForward = useCallback(
    (fromIndex: number, maskBlob: Blob | undefined, count?: number) => {
      const slice =
        count !== undefined
          ? frames.slice(fromIndex + 1, fromIndex + 1 + count)
          : frames.slice(fromIndex + 1);
      if (slice.length === 0) return;
      const targetIds = new Set(slice.map((f) => f.id));
      setFrames((prev) =>
        prev.map((f) => (targetIds.has(f.id) ? { ...f, maskBlob } : f)),
      );
      void bulkUpdateMasks(slice.map((f) => ({ id: f.id, maskBlob })));
    },
    [frames],
  );

  const handleAutoStabilize = useCallback(async () => {
    if (frames.length < 2) return;
    setProcessingStatus('Analyzing tripod jitter…');
    try {
      const res = await analyzeStabilization(frames, {
        autoZoom: true,
        onProgress: (done, total) =>
          setProcessingStatus(`Stabilizing frame ${done}/${total}…`),
      });
      const map = new Map(res.updates.map((u) => [u.id, u.transform]));
      setFrames((prev) =>
        prev.map((f) => ({ ...f, transform: map.get(f.id) ?? f.transform })),
      );
      await bulkUpdateTransforms(res.updates);
      setProcessingStatus(
        `Stabilized (max ${res.maxShiftPx}px · ${Math.round(res.appliedZoom * 100)}% crop)`,
      );
      window.setTimeout(() => setProcessingStatus(null), 2600);
    } catch (err) {
      setProcessingStatus(
        err instanceof Error ? `Stabilize failed: ${err.message}` : 'Stabilize failed',
      );
      window.setTimeout(() => setProcessingStatus(null), 3000);
    }
  }, [frames]);

  const handleResetStabilize = useCallback(async () => {
    const updates = frames.map((f) => ({ id: f.id, transform: { ...DEFAULT_TRANSFORM } }));
    setFrames((prev) => prev.map((f) => ({ ...f, transform: { ...DEFAULT_TRANSFORM } })));
    await bulkUpdateTransforms(updates);
  }, [frames]);

  const handleAutoDeflicker = useCallback(async () => {
    if (frames.length < 2) return;
    setProcessingStatus('Measuring lighting flicker…');
    try {
      const res = await analyzeDeflicker(frames, (done, total) =>
        setProcessingStatus(`Deflickering frame ${done}/${total}…`),
      );
      const map = new Map(res.updates.map((u) => [u.id, u.exposureGain]));
      setFrames((prev) =>
        prev.map((f) => ({ ...f, exposureGain: map.get(f.id) ?? 1 })),
      );
      await bulkUpdateExposureGains(res.updates);
      setProcessingStatus(`Deflickered (max ±${res.maxCorrectionPct}% exposure)`);
      window.setTimeout(() => setProcessingStatus(null), 2600);
    } catch (err) {
      setProcessingStatus(
        err instanceof Error ? `Deflicker failed: ${err.message}` : 'Deflicker failed',
      );
      window.setTimeout(() => setProcessingStatus(null), 3000);
    }
  }, [frames]);

  const handleResetDeflicker = useCallback(async () => {
    const updates = frames.map((f) => ({ id: f.id, exposureGain: 1 }));
    setFrames((prev) => prev.map((f) => ({ ...f, exposureGain: 1 })));
    await bulkUpdateExposureGains(updates);
  }, [frames]);

  const handleUseFrameAsCleanPlate = useCallback(
    async (frame: FrameRecord) => {
      if (!activeProject) return;
      setProcessingStatus('Saving clean plate…');
      try {
        const size = computeCanvasSize(frames, activeProject.aspectRatio, 1080);
        const blob = await renderFrameAsCleanPlate(
          frame,
          size.width,
          size.height,
          activeProject.aspectRatio === 'auto' ? 'contain' : 'cover',
          activeProject.deflickerStrength ?? 1,
        );
        await handleUpdateProject({ cleanPlateBlob: blob, maskFillMode: 'clean-plate' });
        setProcessingStatus('Clean plate set');
        window.setTimeout(() => setProcessingStatus(null), 2000);
      } catch (err) {
        setProcessingStatus(
          err instanceof Error ? `Clean plate failed: ${err.message}` : 'Clean plate failed',
        );
        window.setTimeout(() => setProcessingStatus(null), 2800);
      }
    },
    [activeProject, frames, handleUpdateProject],
  );

  const handleAutoBrewCleanPlate = useCallback(async () => {
    if (!activeProject || frames.length < 2) return;
    setProcessingStatus('Brewing median clean plate…');
    try {
      const size = computeCanvasSize(frames, activeProject.aspectRatio, 1080);
      const blob = await brewMedianCleanPlate(frames, size.width, size.height, {
        maxSamples: 21,
        fit: activeProject.aspectRatio === 'auto' ? 'contain' : 'cover',
        deflickerStrength: activeProject.deflickerStrength ?? 1,
        onProgress: (done, total) =>
          setProcessingStatus(`Brewing clean plate (${done}/${total})…`),
      });
      await handleUpdateProject({ cleanPlateBlob: blob, maskFillMode: 'clean-plate' });
      setProcessingStatus('Clean plate brewed');
      window.setTimeout(() => setProcessingStatus(null), 2200);
    } catch (err) {
      setProcessingStatus(
        err instanceof Error ? `Auto-brew failed: ${err.message}` : 'Auto-brew failed',
      );
      window.setTimeout(() => setProcessingStatus(null), 2800);
    }
  }, [activeProject, frames, handleUpdateProject]);

  const handleCapturedCleanPlate = useCallback(
    async (shot: IngestedFrame) => {
      await handleUpdateProject({ cleanPlateBlob: shot.blob, maskFillMode: 'clean-plate' });
    },
    [handleUpdateProject],
  );

  const handleAutoChromaKey = useCallback(
    async (targetColors: RgbColor[], tolerance: number, scope: 'current' | 'all') => {
      if (!activeProject || frames.length === 0 || targetColors.length === 0) return;
      const size = computeCanvasSize(frames, activeProject.aspectRatio, 1080);
      const fit = activeProject.aspectRatio === 'auto' ? 'contain' : 'cover';
      const deflickerStrength = activeProject.deflickerStrength ?? 1;
      const invert = Boolean(activeProject.maskInvert);

      try {
        if (scope === 'current') {
          const frame = frames[activeIndex];
          if (!frame) return;
          const maskBlob = await generateChromaKeyMaskBlob(frame, size.width, size.height, {
            targetColors,
            tolerance,
            invert,
            fit,
            deflickerStrength,
          });
          handleUpdateFrameMask(frame.id, maskBlob);
          return;
        }

        setProcessingStatus(`Chroma keying 1/${frames.length}…`);
        const updates: Array<{ id: string; maskBlob: Blob | undefined }> = [];
        for (let i = 0; i < frames.length; i++) {
          setProcessingStatus(`Chroma keying ${i + 1}/${frames.length}…`);
          const maskBlob = await generateChromaKeyMaskBlob(frames[i], size.width, size.height, {
            targetColors,
            tolerance,
            invert,
            fit,
            deflickerStrength,
          });
          updates.push({ id: frames[i].id, maskBlob });
          if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
        }
        const map = new Map(updates.map((u) => [u.id, u.maskBlob]));
        setFrames((prev) => prev.map((f) => ({ ...f, maskBlob: map.get(f.id) ?? f.maskBlob })));
        await bulkUpdateMasks(updates);
        setProcessingStatus(`Chroma key applied to ${frames.length} frames`);
        window.setTimeout(() => setProcessingStatus(null), 2200);
      } catch (err) {
        setProcessingStatus(
          err instanceof Error ? `Chroma key failed: ${err.message}` : 'Chroma key failed',
        );
        window.setTimeout(() => setProcessingStatus(null), 2800);
      }
    },
    [activeIndex, activeProject, frames, handleUpdateFrameMask],
  );

  const handleAutoDiffCutout = useCallback(
    async (sensitivity: number, scope: 'current' | 'all') => {
      if (!activeProject || frames.length === 0) return;
      const size = computeCanvasSize(frames, activeProject.aspectRatio, 1080);
      const fit = activeProject.aspectRatio === 'auto' ? 'contain' : 'cover';
      const deflickerStrength = activeProject.deflickerStrength ?? 1;
      const invert = Boolean(activeProject.maskInvert);

      try {
        let plateBlob = activeProject.cleanPlateBlob;
        if (!plateBlob) {
          if (frames.length < 2) {
            setProcessingStatus('Set a clean plate first');
            window.setTimeout(() => setProcessingStatus(null), 2200);
            return;
          }
          setProcessingStatus('Brewing clean plate first…');
          plateBlob = await brewMedianCleanPlate(frames, size.width, size.height, {
            maxSamples: 21,
            fit,
            deflickerStrength,
            onProgress: (done, total) =>
              setProcessingStatus(`Brewing clean plate (${done}/${total})…`),
          });
          await handleUpdateProject({ cleanPlateBlob: plateBlob, maskFillMode: 'chroma-green' });
        } else if (activeProject.maskFillMode === 'clean-plate') {
          await handleUpdateProject({ maskFillMode: 'chroma-green' });
        }

        const plateRgba = await renderCleanPlateRgba(plateBlob, size.width, size.height, fit);

        if (scope === 'current') {
          const frame = frames[activeIndex];
          if (!frame) return;
          setProcessingStatus('Cutting out frame…');
          const maskBlob = await generateDifferenceMaskBlob(frame, size.width, size.height, {
            plateRgba,
            sensitivity,
            invert,
            fit,
            deflickerStrength,
          });
          handleUpdateFrameMask(frame.id, maskBlob);
          setProcessingStatus(null);
          return;
        }

        const updates: Array<{ id: string; maskBlob: Blob | undefined }> = [];
        for (let i = 0; i < frames.length; i++) {
          setProcessingStatus(`Cutting out ${i + 1}/${frames.length}…`);
          const maskBlob = await generateDifferenceMaskBlob(frames[i], size.width, size.height, {
            plateRgba,
            sensitivity,
            invert,
            fit,
            deflickerStrength,
          });
          updates.push({ id: frames[i].id, maskBlob });
          if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
        }
        const map = new Map(updates.map((u) => [u.id, u.maskBlob]));
        setFrames((prev) => prev.map((f) => ({ ...f, maskBlob: map.get(f.id) ?? f.maskBlob })));
        await bulkUpdateMasks(updates);
        setProcessingStatus(`Cutout applied to ${frames.length} frames`);
        window.setTimeout(() => setProcessingStatus(null), 2200);
      } catch (err) {
        setProcessingStatus(
          err instanceof Error ? `Diff cutout failed: ${err.message}` : 'Diff cutout failed',
        );
        window.setTimeout(() => setProcessingStatus(null), 2800);
      }
    },
    [activeIndex, activeProject, frames, handleUpdateFrameMask, handleUpdateProject],
  );

  const handleCreateProject = async (name: string) => {
    const created = await createProject(name);
    await refreshProjects();
    setActiveProjectId(created.id);
    setDrawerOpen(false);
    setMode('editor');
  };

  const handleRenameProject = async (id: string, name: string) => {
    await updateProject(id, { name });
    await refreshProjects();
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    const remaining = await listProjects();
    if (remaining.length === 0) {
      const fresh = await createProject('Lego Shoot 1');
      setProjects([fresh]);
      setActiveProjectId(fresh.id);
    } else {
      setProjects(remaining);
      if (activeProjectId === id) {
        setActiveProjectId(remaining[0].id);
      }
    }
  };

  return (
    <div className="flex h-full w-full flex-col bg-mat text-chalk">
      {/* Hidden batch photo + short video input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm"
        multiple
        className="hidden"
        onChange={(e) => void handleImportFiles(e.target.files)}
      />

      {/* Ultra-minimal single-line top bar (Option B) — never wraps on narrow phones */}
      <header className="safe-top flex h-[46px] shrink-0 items-center justify-between gap-2 bg-mat px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-w-0 items-center gap-2 rounded-md py-1 text-left transition hover:opacity-90 active:scale-[0.98]"
            aria-label="Open projects"
            title={activeProject?.name ?? 'Projects'}
          >
            <span className="h-[9px] w-[9px] shrink-0 rounded-[3px] bg-brick" />
            <span className="truncate text-sm font-semibold text-chalk">
              {activeProject?.name ?? 'BrickSkin'}
            </span>
          </button>
          {activeProject && frames.length > 0 && (
            <span className="shrink-0 font-mono text-xs tabular-nums whitespace-nowrap text-muted-ink">
              {String(Math.min(frames.length, activeIndex + 1)).padStart(2, '0')}/
              {String(frames.length).padStart(2, '0')} · {activeProject.fps}fps
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {mode === 'editor' && (
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="flex h-[30px] items-center gap-1 rounded-full border border-hairline bg-slate-abs px-2.5 text-xs font-medium text-chalk transition hover:bg-keycap active:scale-95 disabled:opacity-40"
              aria-label="Import photos or video"
              title="Import photos or video"
            >
              <ImagePlus className="h-3.5 w-3.5 text-muted-ink" />
              <span className="hidden sm:inline">Import</span>
            </button>
          )}
          {mode !== 'editor' && (
            <button
              type="button"
              onClick={() => setMode('editor')}
              className="h-[30px] rounded-full border border-hairline bg-slate-abs px-3 text-xs font-medium whitespace-nowrap text-chalk transition hover:bg-keycap active:scale-95"
            >
              Studio
            </button>
          )}
          {mode !== 'capture' && (
            <button
              type="button"
              onClick={() => setMode('capture')}
              className="h-[30px] rounded-full border border-hairline bg-slate-abs px-3 text-xs font-medium whitespace-nowrap text-chalk transition hover:bg-keycap active:scale-95"
            >
              Capture
            </button>
          )}
          {mode !== 'export' && (
            <button
              type="button"
              onClick={() => setMode('export')}
              className="h-[30px] rounded-full bg-brick px-3 text-xs font-semibold whitespace-nowrap text-white transition hover:brightness-110 active:scale-95"
            >
              Export
            </button>
          )}
        </div>
      </header>

      {/* Active Mode Content */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeProject && mode === 'editor' && (
          <EditorView
            project={activeProject}
            frames={frames}
            activeIndex={activeIndex}
            isImporting={isImporting}
            importProgress={importProgress}
            processingStatus={processingStatus}
            onSelectFrame={setActiveIndex}
            onImportClick={() => fileInputRef.current?.click()}
            onGoCapture={() => setMode('capture')}
            onUpdateOnion={handleUpdateOnion}
            onUpdateProject={(patch) => void handleUpdateProject(patch)}
            onUpdateFrameTransform={handleUpdateFrameTransform}
            onApplyTransformToFollowing={handleApplyTransformToFollowing}
            onUpdateFrameMask={handleUpdateFrameMask}
            onCarryMaskForward={handleCarryMaskForward}
            onUseFrameAsCleanPlate={(frame) => void handleUseFrameAsCleanPlate(frame)}
            onAutoBrewCleanPlate={() => void handleAutoBrewCleanPlate()}
            onAutoChromaKey={(colors, tol, scope) => void handleAutoChromaKey(colors, tol, scope)}
            onAutoDiffCutout={(sens, scope) => void handleAutoDiffCutout(sens, scope)}
            onAutoStabilize={() => void handleAutoStabilize()}
            onResetStabilize={() => void handleResetStabilize()}
            onAutoDeflicker={() => void handleAutoDeflicker()}
            onResetDeflicker={() => void handleResetDeflicker()}
            onMoveFrame={(from, to) => void handleMoveFrame(from, to)}
            onDuplicateFrame={(idx) => void handleDuplicateFrame(idx)}
            onDeleteFrame={(id) => void handleDeleteFrame(id)}
            onChangeHold={handleChangeHold}
          />
        )}

        {activeProject && mode === 'capture' && (
          <CaptureView
            frames={frames}
            onion={activeProject.onion}
            hasCleanPlate={Boolean(activeProject.cleanPlateBlob)}
            onUpdateOnion={handleUpdateOnion}
            onCaptured={handleCapturedFrame}
            onCapturedCleanPlate={handleCapturedCleanPlate}
            onUndoLast={handleUndoLastCapture}
          />
        )}

        {activeProject && mode === 'export' && (
          <ExportView
            project={activeProject}
            frames={frames}
            activeIndex={activeIndex}
            onUpdateProject={(patch) => void handleUpdateProject(patch)}
          />
        )}
      </main>

      {/* Project Drawer */}
      <ProjectDrawer
        open={drawerOpen}
        projects={projects}
        activeProjectId={activeProjectId}
        onClose={() => setDrawerOpen(false)}
        onSelect={setActiveProjectId}
        onCreate={(name) => void handleCreateProject(name)}
        onRename={(id, name) => void handleRenameProject(id, name)}
        onDelete={(id) => void handleDeleteProject(id)}
      />
    </div>
  );
}

export default App;
