import type { FrameRecord } from '../types';

/**
 * Lightweight LRU cache for decoded ImageBitmaps so scrubbing, playback,
 * and 5-frame onion-skinning stay smooth without exhausting mobile RAM.
 */
export class FrameBitmapCache {
  private cache = new Map<string, ImageBitmap>();
  private inflight = new Map<string, Promise<ImageBitmap>>();
  private maskCache = new Map<string, { blob: Blob; bmp: ImageBitmap }>();
  private maskInflight = new Map<string, Promise<ImageBitmap | null>>();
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

  getMaskSync(frameId: string, expectedBlob?: Blob): ImageBitmap | null {
    const hit = this.maskCache.get(frameId);
    if (!hit) return null;
    if (expectedBlob && hit.blob !== expectedBlob) return null;
    this.maskCache.delete(frameId);
    this.maskCache.set(frameId, hit);
    return hit.bmp;
  }

  async loadMask(frame: FrameRecord): Promise<ImageBitmap | null> {
    if (!frame.maskBlob) {
      this.evictMask(frame.id);
      return null;
    }
    const cached = this.getMaskSync(frame.id, frame.maskBlob);
    if (cached) return cached;

    const existingPromise = this.maskInflight.get(frame.id);
    if (existingPromise) return existingPromise;

    const blob = frame.maskBlob;
    const promise = createImageBitmap(blob)
      .then((bmp) => {
        this.maskInflight.delete(frame.id);
        this.setMask(frame.id, blob, bmp);
        return bmp;
      })
      .catch((err) => {
        this.maskInflight.delete(frame.id);
        throw err;
      });

    this.maskInflight.set(frame.id, promise);
    return promise;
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
      if (f.maskBlob && !this.getMaskSync(f.id, f.maskBlob)) {
        tasks.push(this.loadMask(f).catch(() => null));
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

  private setMask(frameId: string, blob: Blob, bmp: ImageBitmap): void {
    const prev = this.maskCache.get(frameId);
    if (prev) {
      prev.bmp.close();
      this.maskCache.delete(frameId);
    }
    this.maskCache.set(frameId, { blob, bmp });
    while (this.maskCache.size > this.maxEntries) {
      const oldestKey = this.maskCache.keys().next().value;
      if (!oldestKey) break;
      const oldEntry = this.maskCache.get(oldestKey);
      this.maskCache.delete(oldestKey);
      oldEntry?.bmp.close();
    }
  }

  evictMask(frameId: string): void {
    const entry = this.maskCache.get(frameId);
    if (entry) {
      entry.bmp.close();
      this.maskCache.delete(frameId);
    }
  }

  evict(frameId: string): void {
    const bmp = this.cache.get(frameId);
    if (bmp) {
      bmp.close();
      this.cache.delete(frameId);
    }
    this.evictMask(frameId);
  }

  clear(): void {
    for (const bmp of this.cache.values()) {
      bmp.close();
    }
    this.cache.clear();
    this.inflight.clear();
    for (const entry of this.maskCache.values()) {
      entry.bmp.close();
    }
    this.maskCache.clear();
    this.maskInflight.clear();
  }
}
