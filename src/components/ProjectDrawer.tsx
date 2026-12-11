import { useState } from 'react';
import { Film, Plus, Trash2, X, Check } from 'lucide-react';
import type { ProjectRecord } from '../types';

interface ProjectDrawerProps {
  open: boolean;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

export function ProjectDrawer({
  open,
  projects,
  activeProjectId,
  onClose,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: ProjectDrawerProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim() || `Lego Shoot ${projects.length + 1}`;
    onCreate(trimmed);
    setNewName('');
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs"
        onClick={onClose}
      />
      <aside className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-r border-zinc-800 bg-zinc-950 safe-top safe-bottom">
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-zinc-100">
            <Film className="h-5 w-5 text-amber-400" />
            <span>Projects</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close projects"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="flex gap-2 border-b border-zinc-800 p-3">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New project name…"
            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            className="flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-zinc-950 active:scale-95"
          >
            <Plus className="h-4 w-4" />
            New
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-2">
          {projects.map((p) => {
            const isActive = p.id === activeProjectId;
            const isEditing = editingId === p.id;
            return (
              <div
                key={p.id}
                className={`mb-1.5 flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${
                  isActive
                    ? 'border-amber-500/60 bg-amber-500/10'
                    : 'border-zinc-800/80 bg-zinc-900/50 hover:bg-zinc-900'
                }`}
              >
                {isEditing ? (
                  <form
                    className="flex flex-1 items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (editValue.trim()) onRename(p.id, editValue.trim());
                      setEditingId(null);
                    }}
                  >
                    <input
                      autoFocus
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      className="min-w-0 flex-1 rounded border border-amber-500 bg-zinc-950 px-2 py-1 text-sm text-zinc-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded bg-amber-500 p-1 text-zinc-950"
                      aria-label="Save name"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(p.id);
                      onClose();
                    }}
                    onDoubleClick={() => {
                      setEditingId(p.id);
                      setEditValue(p.name);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-medium text-zinc-100">
                      {p.name}
                    </div>
                    <div className="text-xs text-zinc-500">
                      {p.fps} fps · {new Date(p.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                )}

                {!isEditing && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(p.id);
                        setEditValue(p.name);
                      }}
                      className="rounded px-1.5 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                    >
                      Rename
                    </button>
                    {projects.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete "${p.name}" and all its photos?`)) {
                            onDelete(p.id);
                          }
                        }}
                        className="rounded p-1.5 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                        aria-label={`Delete ${p.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="border-t border-zinc-800 px-4 py-3 text-xs text-zinc-500">
          All photos stay 100% local in your browser (IndexedDB).
        </div>
      </aside>
    </div>
  );
}
