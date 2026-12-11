import type { FrameRecord } from '../types';

/**
 * Lightweight LRU cache for decoded ImageBitmaps so scrubbing, playback,
 * and 5-frame onion-skinning stay smooth without exhausting mobile RAM.
 */
export class FrameBitmapCache {
  private cache = new Map<string, ImageBitmap>();
  private inflight = new Map<string, Promise<ImageBitmap>>();
  private maxEntries: number;

  constructor(maxEntries = 36) {
    this.maxEntries = maxEntries;
  }

  getSync(frameId: string): ImageBitmap | null {
    const hit = this.cache.get(frameId);
    if (!hit) return null;
    // Refresh LRU position
    this.cache.delete(frameId);
    this.cache.set(frameId, hit);
    return hit;
  }

  async load(frame: FrameRecord): Promise<ImageBitmap> {
    const cached = this.getSync(frame.id);
    if (cached) return cached;

    const existingPromise = this.inflight.get(frame.id);
    if (existingPromise) return existingPromise;

    const promise = createImageBitmap(frame.blob)
      .then((bmp) => {
        this.inflight.delete(frame.id);
        this.set(frame.id, bmp);
        return bmp;
      })
      .catch((err) => {
        this.inflight.delete(frame.id);
        throw err;
      });

    this.inflight.set(frame.id, promise);
    return promise;
  }

  async prefetchWindow(frames: FrameRecord[], centerIndex: number, before = 6, after = 4): Promise<void> {
    const start = Math.max(0, centerIndex - before);
    const end = Math.min(frames.length - 1, centerIndex + after);
    const tasks: Promise<unknown>[] = [];
    for (let i = start; i <= end; i++) {
      const f = frames[i];
      if (!this.cache.has(f.id)) {
        tasks.push(this.load(f).catch(() => null));
      }
    }
    await Promise.all(tasks);
  }

  private set(frameId: string, bmp: ImageBitmap): void {
    if (this.cache.has(frameId)) {
      this.cache.delete(frameId);
    }
    this.cache.set(frameId, bmp);
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      const oldBmp = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      oldBmp?.close();
    }
  }

  evict(frameId: string): void {
    const bmp = this.cache.get(frameId);
    if (bmp) {
      bmp.close();
      this.cache.delete(frameId);
    }
  }

  clear(): void {
    for (const bmp of this.cache.values()) {
      bmp.close();
    }
    this.cache.clear();
    this.inflight.clear();
  }
}
