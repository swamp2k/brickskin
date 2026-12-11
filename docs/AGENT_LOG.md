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
