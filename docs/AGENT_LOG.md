# Agent Log

## 2026-12-11 — Initial v1 Build
- **Agent**: Antigravity
- **Summary of changes**:
  - Scaffolded `brickskin` mobile-first PWA (Vite + React + TypeScript + Tailwind v4 + `vite-plugin-pwa` + Dexie).
  - Implemented batch photo ingest with natural filename sorting and automatic 1080p downscaling + 240px filmstrip thumbnails.
  - Built unified canvas compositor (`src/engine/compositor.ts`) + LRU `ImageBitmap` cache supporting 0–5 ghost frames, opacity/falloff/blend modes (`Normal`, `Screen`, `Diff`, `Multiply`), touch-drag & D-pad alignment, and "Apply to following frames".
  - Added live camera capture view (`src/components/CaptureView.tsx`) with variable onion-skin overlay, gridlines, Bluetooth/Spacebar shutter trigger, and one-tap Undo.
  - Implemented client-side H.264 MP4 export (`src/engine/exporter.ts`) using WebCodecs + `mp4-muxer` (with `MediaRecorder` fallback), optional baked onion-skin trails, and native mobile Share Sheet support.
  - Added Vitest unit tests for compositor math and natural filename sorting.
- **Gotchas / Decisions**:
  - Kept all canvas/export dimensions even-numbered (`makeEvenDimension`) so H.264 `VideoEncoder` never rejects odd sizes.
  - Live camera requires HTTPS on iOS/Android.
- **Next steps**:
  - Deploy `dist/` to an HTTPS host (Cloudflare Pages or Unraid reverse proxy) and test on physical iPhone/Android devices.
