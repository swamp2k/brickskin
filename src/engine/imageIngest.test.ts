import { describe, expect, it } from 'vitest';
import { sortFilesNaturally } from './imageIngest';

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
