import Dexie, { type EntityTable } from 'dexie';
import {
  DEFAULT_ONION,
  DEFAULT_TRANSFORM,
  type FrameRecord,
  type FrameTransform,
  type ProjectRecord,
} from '../types';

class BrickSkinDB extends Dexie {
  projects!: EntityTable<ProjectRecord, 'id'>;
  frames!: EntityTable<FrameRecord, 'id'>;

  constructor() {
    super('brickskin-db');
    this.version(1).stores({
      projects: 'id, updatedAt',
      frames: 'id, projectId, [projectId+order]',
    });
  }
}

export const db = new BrickSkinDB();

export function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listProjects(): Promise<ProjectRecord[]> {
  return db.projects.orderBy('updatedAt').reverse().toArray();
}

export async function createProject(name = 'Untitled Lego Shoot'): Promise<ProjectRecord> {
  const now = Date.now();
  const project: ProjectRecord = {
    id: createId(),
    name,
    fps: 12,
    aspectRatio: 'auto',
    onion: { ...DEFAULT_ONION },
    bakeOnion: false,
    smoothingMode: 'off',
    deflickerStrength: 1,
    maskFillMode: 'chroma-green',
    createdAt: now,
    updatedAt: now,
  };
  await db.projects.add(project);
  return project;
}

export async function updateProject(
  id: string,
  patch: Partial<Omit<ProjectRecord, 'id' | 'createdAt'>>,
): Promise<void> {
  await db.projects.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteProject(id: string): Promise<void> {
  await db.transaction('rw', db.projects, db.frames, async () => {
    await db.frames.where('projectId').equals(id).delete();
    await db.projects.delete(id);
  });
}

export async function getProjectFrames(projectId: string): Promise<FrameRecord[]> {
  const rows = await db.frames.where('projectId').equals(projectId).toArray();
  return rows.sort((a, b) => a.order - b.order);
}

export async function addFrames(
  projectId: string,
  items: Array<{
    blob: Blob;
    thumbBlob: Blob;
    width: number;
    height: number;
    sourceName?: string;
    hold?: number;
    transform?: FrameTransform;
    maskBlob?: Blob;
  }>,
  insertAfterIndex?: number,
): Promise<FrameRecord[]> {
  const existing = await getProjectFrames(projectId);
  const now = Date.now();

  const newRecords: FrameRecord[] = items.map((item, idx) => ({
    id: createId(),
    projectId,
    order: 0,
    blob: item.blob,
    thumbBlob: item.thumbBlob,
    width: item.width,
    height: item.height,
    hold: item.hold ?? 1,
    transform: item.transform ? { ...item.transform } : { ...DEFAULT_TRANSFORM },
    maskBlob: item.maskBlob,
    createdAt: now + idx,
    sourceName: item.sourceName,
  }));

  const insertAt =
    insertAfterIndex !== undefined && insertAfterIndex >= -1 && insertAfterIndex < existing.length
      ? insertAfterIndex + 1
      : existing.length;

  const merged = [
    ...existing.slice(0, insertAt),
    ...newRecords,
    ...existing.slice(insertAt),
  ].map((frame, i) => ({ ...frame, order: i }));

  await db.transaction('rw', db.frames, db.projects, async () => {
    await db.frames.bulkPut(merged);
    await db.projects.update(projectId, { updatedAt: Date.now() });
  });

  return merged;
}

export async function updateFrame(
  id: string,
  patch: Partial<Omit<FrameRecord, 'id' | 'projectId'>>,
): Promise<void> {
  await db.frames.update(id, patch);
}

export async function bulkUpdateTransforms(
  updates: Array<{ id: string; transform: FrameTransform }>,
): Promise<void> {
  await db.transaction('rw', db.frames, async () => {
    for (const u of updates) {
      await db.frames.update(u.id, { transform: { ...u.transform } });
    }
  });
}

export async function bulkUpdateExposureGains(
  updates: Array<{ id: string; exposureGain: number }>,
): Promise<void> {
  await db.transaction('rw', db.frames, async () => {
    for (const u of updates) {
      await db.frames.update(u.id, { exposureGain: u.exposureGain });
    }
  });
}

export async function bulkUpdateMasks(
  updates: Array<{ id: string; maskBlob: Blob | undefined }>,
): Promise<void> {
  await db.transaction('rw', db.frames, async () => {
    for (const u of updates) {
      await db.frames.update(u.id, { maskBlob: u.maskBlob });
    }
  });
}

export async function deleteFrame(projectId: string, frameId: string): Promise<FrameRecord[]> {
  const existing = await getProjectFrames(projectId);
  const remaining = existing
    .filter((f) => f.id !== frameId)
    .map((f, i) => ({ ...f, order: i }));

  await db.transaction('rw', db.frames, db.projects, async () => {
    await db.frames.delete(frameId);
    await db.frames.bulkPut(remaining);
    await db.projects.update(projectId, { updatedAt: Date.now() });
  });

  return remaining;
}

export async function reorderFrames(
  projectId: string,
  fromIndex: number,
  toIndex: number,
): Promise<FrameRecord[]> {
  const existing = await getProjectFrames(projectId);
  if (
    fromIndex < 0 ||
    fromIndex >= existing.length ||
    toIndex < 0 ||
    toIndex >= existing.length ||
    fromIndex === toIndex
  ) {
    return existing;
  }
  const copy = [...existing];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  const reindexed = copy.map((f, i) => ({ ...f, order: i }));

  await db.transaction('rw', db.frames, db.projects, async () => {
    await db.frames.bulkPut(reindexed);
    await db.projects.update(projectId, { updatedAt: Date.now() });
  });

  return reindexed;
}

export async function duplicateFrame(projectId: string, index: number): Promise<FrameRecord[]> {
  const existing = await getProjectFrames(projectId);
  const target = existing[index];
  if (!target) return existing;

  return addFrames(
    projectId,
    [
      {
        blob: target.blob,
        thumbBlob: target.thumbBlob,
        width: target.width,
        height: target.height,
        hold: target.hold,
        transform: { ...target.transform },
        maskBlob: target.maskBlob,
        sourceName: target.sourceName ? `${target.sourceName} (copy)` : undefined,
      },
    ],
    index,
  );
}

/**
 * Atomically restores a project's settings and full frame list (used by Global Undo).
 */
export async function restoreProjectState(
  projectId: string,
  projectPatch: Partial<Omit<ProjectRecord, 'id' | 'createdAt'>>,
  frames: FrameRecord[],
): Promise<void> {
  await db.transaction('rw', db.projects, db.frames, async () => {
    await db.projects.update(projectId, { ...projectPatch, updatedAt: Date.now() });
    await db.frames.where('projectId').equals(projectId).delete();
    if (frames.length > 0) {
      await db.frames.bulkPut(frames);
    }
  });
}
