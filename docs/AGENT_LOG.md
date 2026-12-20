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
  - Test on physical iPhone/Android devices via HTTPS (`https://brickskin.pages.dev`).

## 2026-12-11 — GitHub Repo & Cloudflare Pages Pull Setup
- **Agent**: Antigravity
- **Summary of changes**:
  - Renamed default branch to `main`, created public repo `https://github.com/swamp2k/brickskin`, and pushed `main`.
  - Created Cloudflare Pages project `brickskin` (`https://brickskin.pages.dev`) connected directly to `swamp2k/brickskin` (`main`, `npm run build` → `dist`, no GitHub Actions).
  - Triggered initial production deployment (`0a11abc6-2382-41df-9c2d-9f6414ca1a31`).

## 2026-12-11 — v2 Motion Smoothing (Auto-Stabilize, Auto-Deflicker, 2x Optical Flow)
- **Agent**: Antigravity
- **Summary of changes**:
  - Extended `FrameRecord` with non-destructive `exposureGain` and `ProjectRecord` with `smoothingMode` (`off | blend-2x | flow-2x`) and `deflickerStrength`.
  - Implemented 2D FFT Phase Correlation Auto-Stabilize (`src/engine/stabilize.ts`) with sub-pixel peak fitting, jump clamping, and optional auto-zoom border crop.
  - Implemented trimmed-mean rolling Auto-Deflicker (`src/engine/deflicker.ts`) integrated into `composeFrameToCanvas`.
  - Implemented Web Worker bidirectional block optical flow (`src/engine/opticalFlow.ts`, `opticalFlow.worker.ts`) and WebGL2 GPU midpoint warper (`src/engine/flowWarp.ts`) with scene-cut protection and CPU fallback.
  - Wired Smooth tab into `EditorView` and 2x Motion Smoothing selector into `ExportView` & `exporter.ts`.
  - Added Vitest unit tests for stabilize, deflicker, and optical flow midpoint synthesis.
- **Next steps**:
  - Test Auto-Stabilize, Auto-Deflicker, and 2x Optical Flow export on real Lego shoots at `https://brickskin.pages.dev`.

## 2026-12-11 — Pocket Brick Desk Portrait UI Redesign
- **Agent**: Antigravity
- **Summary of changes**:
  - Replaced the 6-bar vertical stack with a 3-bar portrait layout (slim top bar with centered `Studio | Camera | Export` pill, compact single-row filmstrip, and bottom thumb tool dock).
  - Moved tool controls (`Onion`, `Align`, `Smooth`, `Timing`) into an on-demand slide-up overlay sheet so the Lego stage keeps ~68% of vertical portrait height and never jumps when opening tools.
  - Floated the transport pill (`Prev`, `Play`, `Next`) over the bottom of the stage and moved per-frame actions (`Move`, `Hold`, `Duplicate`, `Delete`) into a tap-on-active-thumbnail popover in `Filmstrip.tsx`.
  - Applied the functional stop-motion palette (`#121417` cutting mat, `#1D2025` ABS slate, `#2A2F37` keycap, `#E1362B` brick red for transport/shutter, `#F5C518` stud yellow for onion/selection, `#2F80ED` reg blue for align/smooth) and `Space Grotesk` + `JetBrains Mono` typography across `index.html`, `src/index.css`, `App.tsx`, `EditorView.tsx`, `Filmstrip.tsx`, `CaptureView.tsx`, `ExportView.tsx`, and `ProjectDrawer.tsx`.
- **Next steps**:
  - Preview on a physical phone in portrait and verify thumb ergonomics and touch-drag alignment.

## 2026-12-19 — Floating Studio Pill UI & Per-Frame Rig Masking (Chroma Green)
- **Agent**: Antigravity
- **Summary of changes**:
  - Extended `ProjectRecord` (`cleanPlateBlob`, `maskFillMode`) and `FrameRecord` (`maskBlob`) in `src/types.ts` and persisted them in `src/db/storage.ts` (including `bulkUpdateMasks` and copying `maskBlob` on frame duplicate).
  - Updated `src/engine/compositor.ts` (`applyMaskPatch` + `composeFrameToCanvas`), `src/engine/bitmapCache.ts` (mask bitmap LRU cache with blob-identity invalidation), `src/engine/exporter.ts`, and `src/components/ExportView.tsx` so painted masks composite live with Chroma Green (`#00FF00`) or Clean Plate and bake into WebCodecs/MediaRecorder MP4 exports.
  - Refactored `src/App.tsx`, `src/components/EditorView.tsx`, `src/components/Filmstrip.tsx`, and `src/index.css` to Option B's responsive **Floating Studio Pill** layout: ultra-minimal 46px single-line top bar with inline frame/fps readout, aspect-locked stage frame with zero floating HUD overlays, responsive Floating Studio Pill (single floating bar `>= 720px`, 2-row capsule beneath stage `< 720px`), and slim bottom scrub strip with inline round Play button.
  - Implemented interactive per-frame rig masking in `EditorView.tsx`: Erase/Restore brush directly on the stage canvas (`touch-action: none`), adjustable brush size with preview dot, per-frame Undo stack (`Cmd/Ctrl+Z` + Undo button), Carry mask to next frame, and Clear mask in the filmstrip frame menu.
  - Verified `npm run typecheck`, `npm run test` (10/10), `npm run build`, and headless Chromium 390×844 mobile layout checks across all 5 tools (`mask`, `onion`, `align`, `polish`, `timing`) with zero horizontal overflow (`scrollWidth === 390`).
- **Gotchas / Decisions**:
  - Default `maskFillMode` is `'chroma-green'` so Chroma Green punch-out works immediately with zero setup; selecting `'clean-plate'` before a clean plate is set safely avoids painting green over the frame and shows a toast hint.
- **Next steps**:
  - Step 3: Add Clean Plate support (pick frame as clean plate + Auto-brew median clean plate in `src/engine/cleanPlate.ts`).
  - Step 4: Add short video clip ingest (`video/mp4`, `video/quicktime`, `video/webm`) in `src/engine/imageIngest.ts`.

## 2026-12-19 — Clean Plate Support & Short Video Clip Ingest (Steps 3 & 4)
- **Agent**: Antigravity
- **Summary of changes**:
  - Added `src/engine/cleanPlate.ts` (`renderFrameAsCleanPlate`, `brewMedianCleanPlate`, `computeMedianPixels`, `selectSampleIndices`) + Vitest unit tests (`src/engine/cleanPlate.test.ts`) to create clean plates either from any selected frame (preserving alignment/deflicker) or by auto-brewing a per-channel temporal median across up to 21 evenly spaced frames.
  - Wired Clean Plate actions into `App.tsx`, `EditorView.tsx` (inline setup bar when `Clean plate` mode has no plate yet, plus stud indicator dot when loaded), `Filmstrip.tsx` ("Clean plate" and "Auto-brew" in the active-frame popover), and `CaptureView.tsx` ("Plate" shutter button to capture an empty set directly without adding to the timeline).
  - Extended `src/engine/imageIngest.ts` with `isVideoFile`, `computeVideoSampleTimestamps`, and `ingestVideoFile` (client-side `<video>` + `<canvas>` seek loop sampling at project FPS, capped at 300 frames, 1080p max edge + 240px thumbnails) + unit tests in `src/engine/imageIngest.test.ts`.
  - Updated `App.tsx` file picker (`accept="image/*,video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm"`) and `handleImportFiles` to ingest photos and short video clips together.
  - Verified `npm run typecheck`, `npm run test` (14/14 across 6 suites), and `npm run build` all pass.
- **Gotchas / Decisions**:
  - Capped video clip extraction at 300 frames per clip (25s at 12fps) with explicit `<video>` src teardown to keep mobile Safari memory safe.
- **Next steps**:
  - Test end-to-end on real stop-motion footage (import clip -> auto-brew clean plate or chroma-green mask -> export MP4).

## 2026-12-20 — Unraid SAM2.1 GPU Object Tracking + Slide-In Menu & Status Dot
- **Agent**: Antigravity
- **Summary of changes**:
  - Added `server/sam2/` (FastAPI + SAM2.1 Tiny on `pytorch/pytorch:2.5.1-cuda12.1-cudnn9-runtime`, Pascal `sm_61` compatible with CPU state offloading for 4 GB Quadro P1000 VRAM) exposing `GET /health`, `GET /auth/verify`, `POST /preview`, and `POST /track` on port `8795` with Bearer token auth and CORS.
  - Added `.github/workflows/sam2-image.yml` to build and publish `ghcr.io/swamp2k/brickskin-sam:latest` with OCI labels so Unraid Docker auto-detects image updates.
  - Added `src/engine/samClient.ts` for recurring `/health` checks (defaulting to `https://brickskingpu.jeppesen.cc`), token verification, 1-frame preview, and full-timeline tracking.
  - Updated `src/App.tsx` top bar with a clear slide-in menu button (`PanelLeft` icon + project name) and a recurring green/red status dot indicating whether Unraid object tracking is online.
  - Updated `src/components/ProjectDrawer.tsx` with a login-gated Object Tracking section (server URL configuration stays hidden behind the Bearer token login).
  - Added minimal `Track object` flow in `src/components/EditorView.tsx` (only shown when online + signed in): tap `+ Keep` / `− Exclude` pins on a frame → `Preview frame` → `Approve & track all`, writing removal masks directly into `frame.maskBlob`.
- **Gotchas / Decisions**:
  - SAM2 returns removal masks (alpha 255 = background, alpha 0 = kept object) so tracked cutouts plug straight into BrickSkin's existing `maskBlob` + Erase/Restore brush + MP4 exporter with zero compositor changes.
- **Next steps**:
  - Pull/run `ghcr.io/swamp2k/brickskin-sam:latest` on `tower` with `--gpus all` on port `8795` and route `brickskingpu.jeppesen.cc` in Cloudflare Tunnel.

## 2026-12-20 — Global Project Undo (Replacing Mask-Local Undo)
- **Agent**: Antigravity
- **Summary of changes**:
  - Added atomic `restoreProjectState` transaction helper in `src/db/storage.ts`.
  - Implemented a 25-step global project undo stack in `src/App.tsx` (snapshot of project settings + full frame list + active index, referencing immutable Blobs without duplicating binary bytes in RAM) covering mask strokes, SAM2 previews/tracks, clean plate changes, transforms, stabilize/deflicker, frame reorder/duplicate/delete/hold/import/capture, and project settings (with 650ms coalescing for continuous slider/drag edits).
  - Added a persistent **Undo** button in the top bar + global `Cmd/Ctrl+Z` shortcut, and removed the separate mask-local undo stack/button from `src/components/EditorView.tsx`.
  - Verified `npm run typecheck`, `npm run test` (14/14), and `npm run build` pass.

## 2026-12-20 — Public README, Installation Guide & Repo Polish
- **Agent**: Antigravity
- **Summary of changes**:
  - Updated `README.md` with a plain-English overview, full feature summary (rig masking, Chroma Green, Clean Plate + Auto-brew, video ingest, Global Undo, optional SAM2.1 GPU object tracking), and copy-pasteable installation/self-hosting instructions for both the static PWA and the `ghcr.io/swamp2k/brickskin-sam:latest` Docker/Unraid container.
  - Documented the SAM2.1 Tiny (Pascal 4 GB VRAM) and Global Undo architecture decisions in `docs/DECISIONS.md`.
  - Verified both `https://github.com/swamp2k/brickskin` and `ghcr.io/swamp2k/brickskin-sam:latest` are publicly accessible and updated the GitHub repo description and homepage URL.
