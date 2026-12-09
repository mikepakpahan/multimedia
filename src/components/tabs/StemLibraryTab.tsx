import React, { useState, useEffect, useMemo } from 'react';
import {
  Library,
  Play,
  Trash2,
  FolderOpen,
  Search,
  Plus,
  RefreshCw,
  Clock,
  KeyRound,
  Gauge,
  HardDrive,
  Edit3,
  Check,
  X,
  AudioLines,
  Mic,
  Layers,
  Sparkles,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { StemProjectSummary } from '../../types';

interface StemLibraryTabProps {
  activeProjectId?: string | null;
  onOpenProject: (projectId: string) => Promise<void>;
  onCreateNew: () => void;
  onProjectsCountChange?: (count: number) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getModelBadge(model: string, stemCount: number): { label: string; cls: string } {
  if (model === 'htdemucs_2s' || stemCount === 2) {
    return {
      label: '2-Stem Karaoke',
      cls: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/20',
    };
  }
  if (model === 'htdemucs' || stemCount === 4) {
    return {
      label: '4-Stem Band',
      cls: 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/20',
    };
  }
  return {
    label: '6-Stem Lengkap',
    cls: 'bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/20',
  };
}

export const StemLibraryTab: React.FC<StemLibraryTabProps> = ({
  activeProjectId,
  onOpenProject,
  onCreateNew,
  onProjectsCountChange,
}) => {
  const [projects, setProjects] = useState<StemProjectSummary[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [modeFilter, setModeFilter] = useState<'all' | 'htdemucs_6s' | 'htdemucs' | 'htdemucs_2s'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchProjects = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const list = await invoke<StemProjectSummary[]>('list_stem_projects');
      setProjects(list);
      onProjectsCountChange?.(list.length);
    } catch (err) {
      setErrorMsg('Gagal memuat daftar project lagu: ' + String(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchProjects();
  }, []);

  const totalBytes = useMemo(
    () => projects.reduce((acc, p) => acc + (p.size_bytes || 0), 0),
    [projects]
  );

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (modeFilter !== 'all' && p.model !== modeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const inTitle = p.title.toLowerCase().includes(q);
        const inKey = (p.key || '').toLowerCase().includes(q);
        return inTitle || inKey;
      }
      return true;
    });
  }, [projects, modeFilter, searchQuery]);

  const handleOpen = async (id: string) => {
    setOpeningId(id);
    setErrorMsg(null);
    try {
      await onOpenProject(id);
    } catch (err) {
      setErrorMsg('Gagal membuka project: ' + String(err));
    } finally {
      setOpeningId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await invoke('delete_stem_project', { projectId: id });
      setConfirmDeleteId(null);
      const next = projects.filter((p) => p.id !== id);
      setProjects(next);
      onProjectsCountChange?.(next.length);
    } catch (err) {
      setErrorMsg('Gagal menghapus project: ' + String(err));
    }
  };

  const handleSaveRename = async (id: string) => {
    if (!editingTitle.trim()) return;
    try {
      const updated = await invoke<StemProjectSummary>('rename_stem_project', {
        projectId: id,
        newTitle: editingTitle.trim(),
      });
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setEditingId(null);
    } catch (err) {
      setErrorMsg('Gagal mengubah nama project: ' + String(err));
    }
  };

  const handleOpenFolder = async (path: string) => {
    try {
      await invoke('open_output_folder', { path });
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fadeIn pb-12">
      {/* Header Banner */}
      <div className="bg-white/80 dark:bg-[#1E1E1E]/80 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] p-5 md:p-6 rounded-3xl shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-500 border border-indigo-500/20 flex items-center justify-center shrink-0">
              <Library className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-xs font-semibold border border-indigo-200/60 dark:border-indigo-800/40">
                  <Sparkles className="w-3.5 h-3.5" /> Project Tersimpan Lokal
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-slate-600 dark:text-neutral-300 text-[11px] font-semibold">
                  <HardDrive className="w-3 h-3" /> {projects.length} Lagu • {formatBytes(totalBytes)}
                </span>
              </div>
              <h1 className="text-xl md:text-2xl font-semibold text-slate-800 dark:text-slate-100 tracking-tight">
                Koleksi Project Lagu (Stem & Chord)
              </h1>
              <p className="text-xs md:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                Buka kembali lagu yang pernah dipisahkan secara instan tanpa perlu render AI/GPU ulang.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchProjects}
              title="Muat ulang daftar project"
              className="p-2.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-slate-600 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onCreateNew}
              className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-xs hover:shadow transition flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Pisahkan Lagu Baru</span>
            </button>
          </div>
        </div>
      </div>

      {/* Error alert */}
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs flex items-center justify-between">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="font-semibold hover:underline cursor-pointer">
            Tutup
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white/80 dark:bg-[#1E1E1E]/80 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] p-3 rounded-2xl">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari judul lagu atau nada dasar (mis. G Major)..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.08] text-slate-800 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] overflow-x-auto">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'htdemucs_6s', label: '6-Stem' },
            { id: 'htdemucs', label: '4-Stem' },
            { id: 'htdemucs_2s', label: '2-Stem Karaoke' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setModeFilter(tab.id as typeof modeFilter)}
              className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer shrink-0 ${
                modeFilter === tab.id
                  ? 'bg-violet-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-neutral-300 hover:text-violet-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Project List */}
      {isLoading ? (
        <div className="p-12 rounded-3xl bg-white/70 dark:bg-[#1E1E1E]/70 border border-black/[0.06] dark:border-white/[0.08] flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
          <RefreshCw className="w-5 h-5 animate-spin text-violet-500" />
          <span>Memuat koleksi project tersimpan...</span>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="p-12 rounded-3xl bg-white/70 dark:bg-[#1E1E1E]/70 border border-dashed border-slate-300 dark:border-neutral-700 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-violet-500/10 text-violet-500 mx-auto flex items-center justify-center">
            <AudioLines className="w-7 h-7" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-700 dark:text-neutral-200">
              {projects.length === 0
                ? 'Belum Ada Project Lagu Tersimpan'
                : 'Tidak ada lagu yang cocok dengan filter pencarian'}
            </p>
            <p className="text-xs text-slate-400 dark:text-neutral-500 mt-1 max-w-md mx-auto">
              {projects.length === 0
                ? 'Setiap lagu yang Anda pisahkan di menu Pemisah Instrumen akan otomatis tersimpan di sini agar bisa dibuka kembali secara instan kapan saja.'
                : 'Coba ubah kata kunci pencarian atau pilih filter Semua.'}
            </p>
          </div>
          {projects.length === 0 && (
            <button
              onClick={onCreateNew}
              className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-xs transition inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Pisahkan Lagu Pertama Anda
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredProjects.map((proj) => {
            const badge = getModelBadge(proj.model, proj.stem_count);
            const isActive = activeProjectId === proj.id;
            const isEditing = editingId === proj.id;
            const isConfirmingDel = confirmDeleteId === proj.id;

            return (
              <div
                key={proj.id}
                className={`bg-white/85 dark:bg-[#1E1E1E]/85 backdrop-blur-xl border rounded-2xl p-4 flex flex-col justify-between gap-3.5 transition shadow-2xs hover:shadow-sm ${
                  isActive
                    ? 'border-violet-500 ring-1 ring-violet-500/30'
                    : 'border-black/[0.06] dark:border-white/[0.08]'
                }`}
              >
                <div className="space-y-2.5">
                  {/* Top Row: Title + Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          proj.model === 'htdemucs_2s'
                            ? 'bg-rose-500/12 text-rose-500'
                            : 'bg-violet-500/12 text-violet-500'
                        }`}
                      >
                        {proj.model === 'htdemucs_2s' ? (
                          <Mic className="w-5 h-5" />
                        ) : (
                          <Layers className="w-5 h-5" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveRename(proj.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              autoFocus
                              className="flex-1 min-w-0 px-2 py-1 text-xs rounded-lg border border-violet-500 bg-white dark:bg-neutral-800 text-slate-800 dark:text-neutral-100 focus:outline-none"
                            />
                            <button
                              onClick={() => handleSaveRename(proj.id)}
                              className="p-1 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingId(null)}
                              className="p-1 rounded-lg bg-slate-200 dark:bg-neutral-700 text-slate-600 dark:text-neutral-300 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <h3
                              className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate"
                              title={proj.title}
                            >
                              {proj.title}
                            </h3>
                            <button
                              onClick={() => {
                                setEditingId(proj.id);
                                setEditingTitle(proj.title);
                              }}
                              title="Ubah nama project"
                              className="text-slate-400 hover:text-violet-500 transition p-0.5 cursor-pointer shrink-0"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 dark:text-neutral-500 mt-0.5">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {formatDuration(proj.duration)}
                          </span>
                          <span>•</span>
                          <span>{formatBytes(proj.size_bytes)}</span>
                          {proj.created_at > 0 && (
                            <>
                              <span>•</span>
                              <span>{formatDate(proj.created_at)}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border shrink-0 ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* Metadata Chips: Key, BPM & Stems */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {proj.key && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-violet-500/10 text-violet-700 dark:text-violet-300 text-[10px] font-bold">
                        <KeyRound className="w-3 h-3" /> {proj.key}
                      </span>
                    )}
                    {proj.bpm && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px] font-bold">
                        <Gauge className="w-3 h-3" /> {proj.bpm} BPM
                      </span>
                    )}
                    {proj.stem_labels.map((lbl, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] text-slate-600 dark:text-neutral-400 text-[10px] font-medium"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-black/[0.05] dark:border-white/[0.06]">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenFolder(proj.session_dir)}
                      title="Buka folder file stem di Explorer"
                      className="p-2 rounded-xl text-slate-500 hover:text-amber-500 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4" />
                    </button>

                    {isConfirmingDel ? (
                      <div className="flex items-center gap-1 bg-rose-50 dark:bg-rose-950/50 px-2 py-1 rounded-xl border border-rose-200 dark:border-rose-800">
                        <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                          Hapus?
                        </span>
                        <button
                          onClick={() => handleDelete(proj.id)}
                          className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 cursor-pointer"
                        >
                          Ya
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 rounded-lg bg-white dark:bg-neutral-800 text-slate-600 dark:text-neutral-300 text-[10px] font-semibold cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(proj.id)}
                        title="Hapus project ini untuk menghemat penyimpanan"
                        className="p-2 rounded-xl text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <button
                    onClick={() => handleOpen(proj.id)}
                    disabled={openingId === proj.id}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                      isActive
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-violet-600 hover:bg-violet-700 text-white shadow-xs'
                    }`}
                  >
                    {openingId === proj.id ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Membuka...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-white" />
                        <span>{isActive ? 'Sedang Dibuka' : 'Buka di Mixer'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default StemLibraryTab;
