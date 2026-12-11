export interface FrameTransform {
  /** Horizontal offset in pixels (at canvas reference width) */
  dx: number;
  /** Vertical offset in pixels (at canvas reference height) */
  dy: number;
  /** Rotation in degrees */
  rotation: number;
  /** Scale factor (1 = 100%) */
  scale: number;
}

export type OnionBlendMode = 'source-over' | 'screen' | 'multiply' | 'difference';

export interface OnionConfig {
  enabled: boolean;
  /** Number of previous frames to overlay (0..5) */
  prevCount: number;
  /** Number of next frames to overlay in editor (0..1) */
  nextCount: number;
  /** Base opacity of the nearest ghost frame (0..1) */
  opacity: number;
  /** How opacity decays for older ghost frames */
  falloff: 'linear' | 'exponential';
  /** Canvas globalCompositeOperation for ghost layers */
  blendMode: OnionBlendMode;
}

export type AspectRatioOption = 'auto' | '16:9' | '9:16' | '4:3' | '1:1';

export type SmoothingMode = 'off' | 'blend-2x' | 'flow-2x';

export interface ProjectRecord {
  id: string;
  name: string;
  fps: number;
  aspectRatio: AspectRatioOption;
  onion: OnionConfig;
  bakeOnion: boolean;
  /** Motion smoothing applied on export (and optional preview) */
  smoothingMode?: SmoothingMode;
  /** Strength of per-frame exposureGain deflicker (0..1, default 1) */
  deflickerStrength?: number;
  createdAt: number;
  updatedAt: number;
}

export interface FrameRecord {
  id: string;
  projectId: string;
  order: number;
  blob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  /** Number of output frames this shot repeats (1..12) */
  hold: number;
  transform: FrameTransform;
  /** Multiplicative brightness correction computed by Auto-Deflicker (default 1.0) */
  exposureGain?: number;
  createdAt: number;
  sourceName?: string;
}

export type AppMode = 'editor' | 'capture' | 'export';

export const DEFAULT_TRANSFORM: FrameTransform = {
  dx: 0,
  dy: 0,
  rotation: 0,
  scale: 1,
};

export const DEFAULT_ONION: OnionConfig = {
  enabled: true,
  prevCount: 2,
  nextCount: 0,
  opacity: 0.45,
  falloff: 'exponential',
  blendMode: 'source-over',
};
