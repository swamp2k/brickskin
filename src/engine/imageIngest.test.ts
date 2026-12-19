import { describe, expect, it } from 'vitest';
import {
  computeVideoSampleTimestamps,
  isVideoFile,
  sortFilesNaturally,
} from './imageIngest';

describe('sortFilesNaturally', () => {
  it('sorts numbered camera filenames in natural numeric order', () => {
    const makeFile = (name: string) => new File([''], name, { type: 'image/jpeg' });
    const sorted = sortFilesNaturally([
      makeFile('IMG_10.jpg'),
      makeFile('IMG_2.jpg'),
      makeFile('IMG_1.jpg'),
      makeFile('IMG_20.jpg'),
      makeFile('IMG_3.jpg'),
    ]);
    expect(sorted.map((f) => f.name)).toEqual([
      'IMG_1.jpg',
      'IMG_2.jpg',
      'IMG_3.jpg',
      'IMG_10.jpg',
      'IMG_20.jpg',
    ]);
  });
});

describe('video clip ingest helpers', () => {
  it('detects supported video files by MIME type or extension', () => {
    expect(isVideoFile({ name: 'clip.mp4', type: 'video/mp4' })).toBe(true);
    expect(isVideoFile({ name: 'overlay.MOV', type: '' })).toBe(true);
    expect(isVideoFile({ name: 'shot.webm', type: 'video/webm' })).toBe(true);
    expect(isVideoFile({ name: 'frame_01.jpg', type: 'image/jpeg' })).toBe(false);
  });

  it('computes evenly spaced timestamps at target FPS with a max frame cap', () => {
    const twoSec = computeVideoSampleTimestamps(2.0, 12, 300);
    expect(twoSec).toHaveLength(24);
    expect(twoSec[0]).toBeGreaterThanOrEqual(0);
    expect(twoSec[twoSec.length - 1]).toBeLessThan(2.0);

    const capped = computeVideoSampleTimestamps(60, 12, 50);
    expect(capped).toHaveLength(50);
    expect(computeVideoSampleTimestamps(0, 12)).toEqual([]);
  });
});
