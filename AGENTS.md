# AGENTS.md — BrickSkin

## Stack
- Vite 6 + React 19 + TypeScript + Tailwind CSS v4 (`@tailwindcss/vite`)
- PWA: `vite-plugin-pwa` (Workbox offline precache + standalone manifest)
- Storage: `dexie` (IndexedDB `brickskin-db`, tables: `projects`, `frames`)
- Video Export: WebCodecs (`VideoEncoder` H.264) + `mp4-muxer` (fallback: `MediaRecorder`)
- Tests: `vitest`

## Commands
- `npm run dev` — local dev server (`--host`)
- `npm run typecheck` — `tsc --noEmit`
- `npm run test` — `vitest run`
- `npm run build` — `tsc -b && vite build`

## Key Modules
- `src/types.ts` — Core types (`ProjectRecord`, `FrameRecord`, `OnionConfig`, `FrameTransform`)
- `src/db/storage.ts` — Dexie DB and CRUD helpers
- `src/engine/imageIngest.ts` — Natural file sorting, 1080p resize + 240px thumbnail generation, short video clip frame extraction, live video capture
- `src/engine/compositor.ts` — Unified canvas compositor (transforms + exposureGain deflicker + per-frame rig mask with Chroma Green / Clean Plate + variable onion-skinning + timeline hold expansion)
- `src/engine/cleanPlate.ts` — Single-frame clean plate renderer and per-pixel temporal median Auto-brew clean plate generator
- `src/engine/samClient.ts` — Client for self-hosted Unraid SAM2.1 GPU object tracking (`GET /health`, `/auth/verify`, `/preview`, `/track`)
- `server/sam2/` — FastAPI + SAM2.1 Tiny Docker service published to `ghcr.io/swamp2k/brickskin-sam:latest` via `.github/workflows/sam2-image.yml`
- `src/engine/stabilize.ts` — 2D radix-2 FFT phase correlation for Auto-Stabilize (tripod jitter removal)
- `src/engine/deflicker.ts` — Trimmed-mean histogram luma & rolling window Auto-Deflicker
- `src/engine/opticalFlow.ts` + `opticalFlow.worker.ts` + `flowWarp.ts` — Bidirectional midpoint optical flow (Web Worker) + WebGL2 GPU midpoint warper (CPU fallback)
- `src/engine/bitmapCache.ts` — LRU `ImageBitmap` cache (prevents mobile Safari OOM)
- `src/engine/exporter.ts` — Frame-accurate MP4 export with optional baked onion-skin trails and 2x Blend / 2x Optical Flow smoothing
- `src/components/` — `EditorView`, `CaptureView`, `ExportView`, `Filmstrip`, `ProjectDrawer`
