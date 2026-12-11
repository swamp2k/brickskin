import { useEffect, useMemo, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ImagePlus,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import type { FrameRecord } from '../types';

interface FilmstripProps {
  frames: FrameRecord[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onImportClick: () => void;
  onMove: (from: number, to: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (frameId: string) => void;
  onChangeHold: (frameId: string, hold: number) => void;
}

function isTransformed(frame: FrameRecord): boolean {
  const t = frame.transform;
  return t.dx !== 0 || t.dy !== 0 || t.rotation !== 0 || t.scale !== 1;
}

export function Filmstrip({
  frames,
  activeIndex,
  onSelect,
  onImportClick,
  onMove,
  onDuplicate,
  onDelete,
  onChangeHold,
}: FilmstripProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  // Create and clean up thumbnail object URLs without leaking memory
  const thumbUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of frames) {
      map.set(f.id, URL.createObjectURL(f.thumbBlob));
    }
    return map;
  }, [frames]);

  useEffect(() => {
    return () => {
      for (const url of thumbUrls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [thumbUrls]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [activeIndex]);

  const activeFrame = frames[activeIndex];

  return (
    <div className="border-t border-zinc-800 bg-zinc-950/95">
      {/* Selected frame quick toolbar */}
      {activeFrame && (
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 px-3 py-1.5 text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => onMove(activeIndex, activeIndex - 1)}
              className="rounded-lg bg-zinc-900 p-1.5 text-zinc-300 disabled:opacity-30 active:bg-zinc-800"
              aria-label="Move frame left"
              title="Move frame left"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={activeIndex >= frames.length - 1}
              onClick={() => onMove(activeIndex, activeIndex + 1)}
              className="rounded-lg bg-zinc-900 p-1.5 text-zinc-300 disabled:opacity-30 active:bg-zinc-800"
              aria-label="Move frame right"
              title="Move frame right"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-1 font-mono text-zinc-400">
              #{activeIndex + 1}/{frames.length}
            </span>
          </div>

          {/* Hold control */}
          <div className="flex items-center gap-1 rounded-lg bg-zinc-900 px-1.5 py-0.5">
            <span className="text-[11px] text-zinc-400">Hold</span>
            <button
              type="button"
              disabled={activeFrame.hold <= 1}
              onClick={() => onChangeHold(activeFrame.id, Math.max(1, activeFrame.hold - 1))}
              className="rounded p-1 text-zinc-300 disabled:opacity-30 active:bg-zinc-800"
              aria-label="Decrease hold"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[2ch] text-center font-mono font-semibold text-amber-400">
              {activeFrame.hold}x
            </span>
            <button
              type="button"
              disabled={activeFrame.hold >= 12}
              onClick={() => onChangeHold(activeFrame.id, Math.min(12, activeFrame.hold + 1))}
              className="rounded p-1 text-zinc-300 disabled:opacity-30 active:bg-zinc-800"
              aria-label="Increase hold"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Duplicate & Delete */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onDuplicate(activeIndex)}
              className="rounded-lg bg-zinc-900 p-1.5 text-zinc-300 active:bg-zinc-800"
              aria-label="Duplicate frame"
              title="Duplicate frame"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(activeFrame.id)}
              className="rounded-lg bg-zinc-900 p-1.5 text-red-400 active:bg-red-500/20"
              aria-label="Delete frame"
              title="Delete frame"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Horizontal filmstrip */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3 py-2">
        {frames.map((frame, index) => {
          const selected = index === activeIndex;
          const url = thumbUrls.get(frame.id);
          return (
            <button
              key={frame.id}
              ref={selected ? activeRef : null}
              type="button"
              onClick={() => onSelect(index)}
              className={`relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                selected
                  ? 'border-amber-400 ring-2 ring-amber-400/30'
                  : 'border-zinc-800 opacity-75 hover:opacity-100'
              }`}
            >
              {url && (
                <img
                  src={url}
                  alt={`Frame ${index + 1}`}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              )}
              <span className="absolute bottom-0.5 left-0.5 rounded bg-black/75 px-1 text-[10px] font-mono text-zinc-200">
                {index + 1}
              </span>
              {frame.hold > 1 && (
                <span className="absolute top-0.5 right-0.5 rounded bg-amber-500 px-1 text-[10px] font-bold text-zinc-950">
                  {frame.hold}x
                </span>
              )}
              {isTransformed(frame) && (
                <span
                  className="absolute top-1 left-1 h-1.5 w-1.5 rounded-full bg-sky-400"
                  title="Aligned"
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={onImportClick}
          className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-zinc-700 bg-zinc-900/60 text-zinc-400 hover:border-amber-500/70 hover:text-amber-400 active:scale-95"
        >
          <ImagePlus className="h-4 w-4" />
          <span className="text-[10px] font-medium">Add</span>
        </button>
      </div>
    </div>
  );
}
