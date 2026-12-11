import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ImagePlus,
  Minus,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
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
  const [menuOpen, setMenuOpen] = useState(false);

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

  // Close popover if active frame disappears
  useEffect(() => {
    if (!activeFrame && menuOpen) {
      setMenuOpen(false);
    }
  }, [activeFrame, menuOpen]);

  return (
    <div className="relative shrink-0 border-t border-hairline bg-mat">
      {/* On-demand Frame Action Popover (opens when tapping active thumbnail) */}
      {menuOpen && activeFrame && (
        <div className="absolute inset-x-2.5 bottom-full z-30 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-slate-abs/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md">
          {/* Reorder + Frame # */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => onMove(activeIndex, activeIndex - 1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-keycap text-chalk disabled:opacity-30 active:scale-95"
              aria-label="Move frame left"
              title="Move frame left"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={activeIndex >= frames.length - 1}
              onClick={() => onMove(activeIndex, activeIndex + 1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-keycap text-chalk disabled:opacity-30 active:scale-95"
              aria-label="Move frame right"
              title="Move frame right"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-1 font-mono tabular-nums text-muted-ink">
              #{activeIndex + 1}
            </span>
          </div>

          {/* Hold stepper */}
          <div className="flex items-center gap-1 rounded-xl bg-mat px-1.5 py-1 ring-1 ring-hairline">
            <span className="px-1 text-[11px] text-muted-ink">Hold</span>
            <button
              type="button"
              disabled={activeFrame.hold <= 1}
              onClick={() =>
                onChangeHold(activeFrame.id, Math.max(1, activeFrame.hold - 1))
              }
              className="flex h-6 w-6 items-center justify-center rounded-md bg-keycap text-chalk disabled:opacity-30"
              aria-label="Decrease hold"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[2.4ch] text-center font-mono font-semibold tabular-nums text-stud">
              {activeFrame.hold}x
            </span>
            <button
              type="button"
              disabled={activeFrame.hold >= 12}
              onClick={() =>
                onChangeHold(activeFrame.id, Math.min(12, activeFrame.hold + 1))
              }
              className="flex h-6 w-6 items-center justify-center rounded-md bg-keycap text-chalk disabled:opacity-30"
              aria-label="Increase hold"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Duplicate, Delete, Close */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onDuplicate(activeIndex)}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-keycap text-chalk active:scale-95"
              aria-label="Duplicate frame"
              title="Duplicate frame"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onDelete(activeFrame.id);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-keycap text-brick active:bg-brick/20"
              aria-label="Delete frame"
              title="Delete frame"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-ink hover:bg-keycap hover:text-chalk"
              aria-label="Close frame menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Single-Row Horizontal Filmstrip */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3 py-2.5">
        {frames.map((frame, index) => {
          const selected = index === activeIndex;
          const url = thumbUrls.get(frame.id);
          return (
            <button
              key={frame.id}
              ref={selected ? activeRef : null}
              type="button"
              onClick={() => {
                if (selected) {
                  setMenuOpen((o) => !o);
                } else {
                  setMenuOpen(false);
                  onSelect(index);
                }
              }}
              className={`relative h-14 w-[74px] shrink-0 overflow-hidden rounded-lg border-2 transition ${
                selected
                  ? 'border-stud ring-2 ring-stud/25'
                  : 'border-hairline opacity-75 hover:opacity-100'
              }`}
              title={selected ? 'Tap again for frame options' : `Frame ${index + 1}`}
            >
              {url && (
                <img
                  src={url}
                  alt={`Frame ${index + 1}`}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              )}
              <span className="absolute bottom-0.5 left-0.5 rounded bg-mat/80 px-1 font-mono text-[10px] tabular-nums text-chalk">
                {index + 1}
              </span>
              {selected && (
                <span className="absolute right-0.5 bottom-0.5 flex h-4 w-4 items-center justify-center rounded bg-stud text-mat">
                  <SlidersHorizontal className="h-2.5 w-2.5" />
                </span>
              )}
              {frame.hold > 1 && (
                <span className="absolute top-0.5 right-0.5 rounded bg-stud px-1 font-mono text-[10px] font-bold text-mat">
                  {frame.hold}x
                </span>
              )}
              {isTransformed(frame) && (
                <span
                  className="absolute top-1 left-1 h-1.5 w-1.5 rounded-full bg-reg"
                  title="Aligned"
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={onImportClick}
          className="flex h-14 w-[74px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-hairline bg-slate-abs/60 text-muted-ink transition hover:border-stud/70 hover:text-stud active:scale-95"
        >
          <ImagePlus className="h-4 w-4" />
          <span className="text-[10px] font-medium">Add</span>
        </button>
      </div>
    </div>
  );
}
