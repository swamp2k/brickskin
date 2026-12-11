import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  FolderOpen,
  ImagePlus,
  Layers,
} from 'lucide-react';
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
  sortFilesNaturally,
  type IngestedFrame,
} from './engine/imageIngest';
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
      Array.from(fileList).filter((f) => f.type.startsWith('image/') || !f.type),
    );
    if (files.length === 0) return;

    setIsImporting(true);
    const ingested: IngestedFrame[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setImportProgress(`Importing photo ${i + 1} of ${files.length}…`);
        try {
          const item = await ingestImageFile(files[i], 1920, files[i].name);
          ingested.push(item);
        } catch (err) {
          console.warn(`Skipped ${files[i].name}:`, err);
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
    <div className="flex h-full w-full flex-col bg-zinc-950 text-zinc-100">
      {/* Hidden batch photo input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => void handleImportFiles(e.target.files)}
      />

      {/* Top Header */}
      <header className="safe-top flex items-center justify-between border-b border-zinc-800 bg-zinc-950/95 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-1 hover:bg-zinc-900 active:scale-98"
        >
          <FolderOpen className="h-5 w-5 shrink-0 text-amber-400" />
          <span className="truncate text-sm font-semibold text-zinc-100">
            {activeProject?.name ?? 'BrickSkin'}
          </span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 border border-zinc-800 active:scale-95 disabled:opacity-50"
          >
            <ImagePlus className="h-4 w-4 text-amber-400" />
            <span>Import</span>
          </button>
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
            onUpdateOnion={handleUpdateOnion}
            onCaptured={handleCapturedFrame}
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

      {/* Bottom Mode Nav */}
      <nav className="safe-bottom grid grid-cols-3 border-t border-zinc-800 bg-zinc-950 px-2 pt-1.5 pb-1.5 text-xs">
        {(
          [
            { id: 'editor', label: 'Studio', Icon: Layers },
            { id: 'capture', label: 'Camera', Icon: Camera },
            { id: 'export', label: 'Export', Icon: Download },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 font-medium transition ${
                active
                  ? 'bg-amber-500/15 text-amber-400'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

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
