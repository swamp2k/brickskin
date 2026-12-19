import { useState } from 'react';
import { Check, Film, Lock, LogOut, Plus, Trash2, X } from 'lucide-react';
import type { ProjectRecord } from '../types';
import type { SamConfig, SamHealth } from '../engine/samClient';

interface ProjectDrawerProps {
  open: boolean;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  samHealth: SamHealth;
  samConfig: SamConfig;
  samSignedIn: boolean;
  onSamLogin: (token: string) => Promise<{ ok: boolean; error?: string }>;
  onSamLogout: () => void;
  onSamUpdateUrl: (url: string) => void;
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
  samHealth,
  samConfig,
  samSignedIn,
  onSamLogin,
  onSamLogout,
  onSamUpdateUrl,
  onClose,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: ProjectDrawerProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [urlInput, setUrlInput] = useState(samConfig.serverUrl);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [urlSaved, setUrlSaved] = useState(false);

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
      <aside className="safe-top safe-bottom relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-r border-hairline bg-slate-abs">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-chalk">
            <Film className="h-5 w-5 text-stud" />
            <span>Projects</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-ink hover:bg-keycap hover:text-chalk"
            aria-label="Close projects"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="flex gap-2 border-b border-hairline p-3">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New project name…"
            className="min-w-0 flex-1 rounded-xl border border-hairline bg-mat px-3 py-2 text-sm text-chalk placeholder:text-muted-ink focus:border-stud focus:outline-none"
          />
          <button
            type="submit"
            className="flex items-center gap-1 rounded-xl bg-stud px-3.5 py-2 text-sm font-semibold text-mat active:scale-95"
          >
            <Plus className="h-4 w-4" />
            New
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-2.5">
          {projects.map((p) => {
            const isActive = p.id === activeProjectId;
            const isEditing = editingId === p.id;
            return (
              <div
                key={p.id}
                className={`mb-1.5 flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${
                  isActive
                    ? 'border-stud/60 bg-stud/10'
                    : 'border-hairline bg-mat/60 hover:bg-keycap/60'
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
                      className="min-w-0 flex-1 rounded-lg border border-stud bg-mat px-2 py-1 text-sm text-chalk focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-stud p-1.5 text-mat"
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
                    <div className="truncate text-sm font-medium text-chalk">
                      {p.name}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-muted-ink">
                      {p.fps} fps / {new Date(p.updatedAt).toLocaleDateString()}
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
                      className="rounded-lg px-2 py-1 text-xs text-muted-ink hover:bg-keycap hover:text-chalk"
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
                        className="rounded-lg p-1.5 text-muted-ink hover:bg-brick/15 hover:text-brick"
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

        {/* Login-gated Object Tracking section (config hidden until signed in) */}
        <div className="border-t border-hairline p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-chalk">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  samHealth.online
                    ? samHealth.ready
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                      : 'animate-pulse bg-amber-400'
                    : 'bg-brick'
                }`}
              />
              <span>Object tracking</span>
            </div>
            <span className="truncate font-mono text-[11px] text-muted-ink">
              {samHealth.online
                ? samHealth.ready
                  ? samHealth.gpu || 'Online'
                  : 'Loading…'
                : 'Offline'}
            </span>
          </div>

          {!samSignedIn ? (
            <form
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!tokenInput.trim() || authBusy) return;
                setAuthBusy(true);
                setAuthError(null);
                const res = await onSamLogin(tokenInput.trim());
                setAuthBusy(false);
                if (res.ok) {
                  setTokenInput('');
                } else {
                  setAuthError(res.error ?? 'Sign in failed');
                }
              }}
            >
              <div className="flex gap-1.5">
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Access token…"
                  autoComplete="current-password"
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-mat px-2.5 py-1.5 text-xs text-chalk placeholder:text-muted-ink focus:border-brick focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={authBusy || !tokenInput.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-keycap px-2.5 py-1.5 text-xs font-semibold text-chalk transition hover:bg-keycap-hover disabled:opacity-40"
                >
                  <Lock className="h-3 w-3" />
                  <span>{authBusy ? '…' : 'Sign in'}</span>
                </button>
              </div>
              {authError && (
                <p className="text-[11px] text-brick">{authError}</p>
              )}
            </form>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-emerald-400">Signed in</span>
                <button
                  type="button"
                  onClick={onSamLogout}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-muted-ink hover:bg-keycap hover:text-chalk"
                >
                  <LogOut className="h-3 w-3" />
                  Sign out
                </button>
              </div>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSamUpdateUrl(urlInput);
                  setUrlSaved(true);
                  window.setTimeout(() => setUrlSaved(false), 1500);
                }}
              >
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://brickskingpu.jeppesen.cc"
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-mat px-2.5 py-1.5 font-mono text-[11px] text-chalk focus:border-brick focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-keycap px-2.5 py-1.5 text-[11px] font-semibold text-chalk hover:bg-keycap-hover"
                >
                  {urlSaved ? 'Saved' : 'Save'}
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="border-t border-hairline px-4 py-2.5 text-[11px] text-muted-ink">
          All photos stay local in your browser (IndexedDB).
        </div>
      </aside>
    </div>
  );
}
