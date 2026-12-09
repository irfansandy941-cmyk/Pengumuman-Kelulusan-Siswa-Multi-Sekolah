import { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  CheckCircle2,
  CloudUpload,
  Eye,
  FileText,
  FolderSync,
  ImagePlus,
  Italic,
  Landmark,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Type,
} from 'lucide-react';
import type {
  PaperSize,
  SchoolPublic,
  SklFontFamilyId,
  SklHeaderLine,
  SklMode,
  SklTemplateConfig,
  StudentRecord,
} from '../types/portal';
import {
  getDefaultSklConfig,
  normalizeSklConfig,
  SKL_FONT_OPTIONS,
} from '../utils/portalLogic';
import { GoogleSignInButton } from './GoogleSignInButton';
import { SklDocumentSheet } from './SklDocumentView';

interface SklTemplateEditorProps {
  school: SchoolPublic;
  sampleStudent?: StudentRecord | null;
  saving: boolean;
  onSave: (config: SklTemplateConfig, silent?: boolean) => Promise<void> | void;
  onUploadRegionalLogo?: (file: File) => Promise<void> | void;
  onRemoveRegionalLogo?: () => Promise<void> | void;
  onUploadSchoolLogo?: (file: File) => Promise<void> | void;
  onUpdateSklMode?: (mode: SklMode, folderUrl?: string) => Promise<void> | void;
  onSyncDriveSkls?: (folderUrl: string, manualText: string) => Promise<void> | void;
  syncingDriveSkls?: boolean;
  driveSklResult?: { matchedCount: number; totalDriveFiles: number; message: string } | null;
  linkedDriveSklCount?: number;
  totalStudentsCount?: number;
  googleConnectedEmail?: string | null;
  onGoogleSignIn?: () => Promise<void> | void;
}

function buildFallbackSampleStudent(school: SchoolPublic): StudentRecord {
  return {
    schoolId: school.schoolId,
    studentId: 'preview-sample',
    nisn: '0081234567',
    nis: '23240101',
    name: 'Alya Putri Ramadhani',
    className: 'XII IPA 1',
    major: 'MIPA',
    birthPlace: school.city || 'Jakarta',
    birthDate: '2008-04-12',
    examToken: 'CONTOH-01',
    status: 'LULUS',
    averageScore: 91.45,
    sklNumber: `${school.letterNumberPrefix || '421/SKL/2026'}/001`,
    notes: 'Telah menyelesaikan seluruh rangkaian pembelajaran dan ujian satuan pendidikan.',
    photoUrl: '',
    updatedAt: new Date().toISOString(),
  };
}

export function SklTemplateEditor({
  school,
  sampleStudent,
  saving,
  onSave,
  onUploadRegionalLogo,
  onRemoveRegionalLogo,
  onUploadSchoolLogo,
  onUpdateSklMode,
  onSyncDriveSkls,
  syncingDriveSkls = false,
  driveSklResult = null,
  linkedDriveSklCount = 0,
  totalStudentsCount = 0,
  googleConnectedEmail = null,
  onGoogleSignIn,
}: SklTemplateEditorProps) {
  const [config, setConfig] = useState<SklTemplateConfig>(() =>
    normalizeSklConfig(school.sklConfig, school),
  );
  const [previewPaper, setPreviewPaper] = useState<PaperSize>('A4');
  const [sklMode, setSklMode] = useState<SklMode>(school.sklMode || 'auto');
  const [sklDriveFolderUrl, setSklDriveFolderUrl] = useState(school.sklDriveFolderUrl || '');
  const [manualDriveSklText, setManualDriveSklText] = useState('');
  const [autoSaveNote, setAutoSaveNote] = useState<'idle' | 'saving' | 'saved'>('idle');

  const isDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isDirtyRef.current) {
      setConfig(normalizeSklConfig(school.sklConfig, school));
    }
    setSklMode(school.sklMode || 'auto');
    setSklDriveFolderUrl(school.sklDriveFolderUrl || '');
  }, [school]);

  // Debounced auto-save so every Kop/SKL change is safely persisted without losing work
  useEffect(() => {
    if (!isDirtyRef.current) return;
    setAutoSaveNote('saving');
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(async () => {
      try {
        await onSave(config, true);
        isDirtyRef.current = false;
        setAutoSaveNote('saved');
      } catch {
        setAutoSaveNote('idle');
      }
    }, 900);
    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [config, onSave]);

  const mutateConfig = (updater: (prev: SklTemplateConfig) => SklTemplateConfig) => {
    isDirtyRef.current = true;
    setConfig(updater);
  };

  const previewStudent = sampleStudent || buildFallbackSampleStudent(school);

  const updateLine = (index: number, patch: Partial<SklHeaderLine>) => {
    mutateConfig((prev) => ({
      ...prev,
      headerLines: prev.headerLines.map((line, idx) =>
        idx === index ? { ...line, ...patch } : line,
      ),
    }));
  };

  const addLine = () => {
    mutateConfig((prev) => {
      if (prev.headerLines.length >= 6) return prev;
      return {
        ...prev,
        headerLines: [
          ...prev.headerLines,
          {
            id: `line-${Date.now()}-${prev.headerLines.length + 1}`,
            text: 'Alamat / Kontak / Website Resmi Sekolah',
            fontSize: 11,
            bold: false,
            italic: false,
            uppercase: false,
          },
        ],
      };
    });
  };

  const removeLine = (index: number) => {
    mutateConfig((prev) => {
      if (prev.headerLines.length <= 1) return prev;
      return {
        ...prev,
        headerLines: prev.headerLines.filter((_, idx) => idx !== index),
      };
    });
  };

  const moveLine = (index: number, direction: -1 | 1) => {
    mutateConfig((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.headerLines.length) return prev;
      const next = [...prev.headerLines];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, headerLines: next };
    });
  };

  const handleResetDefault = () => {
    mutateConfig(() => getDefaultSklConfig(school));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    isDirtyRef.current = false;
    void onSave(config, false);
  };

  const handleSelectMode = async (mode: SklMode) => {
    setSklMode(mode);
    if (onUpdateSklMode) {
      await onUpdateSklMode(mode, sklDriveFolderUrl);
    }
  };

  return (
    <div data-testid="skl-template-editor" className="space-y-6">
      {/* Header Bar */}
      <div className="theme-surface border theme-border rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-editorial text-xl font-semibold theme-text">
            Pengaturan Kop Surat, Isi &amp; Sumber SKL
          </h2>
          <p className="text-xs sm:text-sm theme-text-secondary mt-1">
            Pilih sumber SKL (Otomatis dari aplikasi atau Upload PDF Google Drive), atur Logo Provinsi/Kabupaten (Kiri) &amp; Logo Sekolah (Kanan), font, margin kertas, dan spasi.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {autoSaveNote === 'saving' && (
            <span className="text-xs theme-muted">Menyimpan otomatis...</span>
          )}
          {autoSaveNote === 'saved' && !saving && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Tersimpan otomatis
            </span>
          )}
          <button
            type="button"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl theme-surface-muted border theme-border theme-text-secondary hover:theme-text"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset Bawaan
          </button>
          <button
            type="button"
            onClick={() => {
              isDirtyRef.current = false;
              void onSave(config, false);
            }}
            disabled={saving}
            data-testid="save-skl-template-btn"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            {saving ? 'Menyimpan...' : 'Simpan Desain SKL'}
          </button>
        </div>
      </div>

      {/* Mode Sumber SKL: SKL Otomatis vs SKL Upload Google Drive */}
      <div className="theme-surface border theme-border rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b theme-border">
          <div>
            <h3 className="font-editorial text-base font-semibold theme-text">
              Sumber Dokumen SKL Siswa
            </h3>
            <p className="text-xs theme-muted mt-0.5">
              Tentukan apakah siswa mengunduh SKL yang dibuat otomatis oleh aplikasi atau file SKL PDF dari Google Drive sekolah.
            </p>
          </div>
          {totalStudentsCount > 0 && (
            <span className="text-xs font-mono theme-text-secondary px-2.5 py-1 rounded-lg theme-surface-muted border theme-border">
              SKL Drive terhubung: {linkedDriveSklCount}/{totalStudentsCount} siswa
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            data-testid="skl-mode-auto-btn"
            onClick={() => void handleSelectMode('auto')}
            className={`text-left p-4 rounded-xl border transition-all ${
              sklMode === 'auto'
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-600/30'
                : 'theme-surface-muted theme-border hover:opacity-90'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-sm theme-text">
              <FileText className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              SKL Otomatis (Aplikasi)
            </div>
            <p className="text-xs theme-text-secondary mt-1">
              Dokumen SKL dibuat otomatis sesuai Kop Surat, font, margin, tanda tangan, dan cap yang diatur di bawah ini (mendukung A4 &amp; F4).
            </p>
          </button>

          <button
            type="button"
            data-testid="skl-mode-drive-btn"
            onClick={() => void handleSelectMode('drive')}
            className={`text-left p-4 rounded-xl border transition-all ${
              sklMode === 'drive'
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-600/30'
                : 'theme-surface-muted theme-border hover:opacity-90'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-sm theme-text">
              <CloudUpload className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              SKL Upload dari Google Drive
            </div>
            <p className="text-xs theme-text-secondary mt-1">
              Unggah file SKL PDF bertanda tangan basah ke folder Google Drive dengan nama file berisi NISN (mis. 0081234567.pdf).
            </p>
          </button>
        </div>

        {sklMode === 'drive' && (
          <div
            data-testid="skl-drive-panel"
            className="p-4 rounded-xl theme-surface-muted border theme-border space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold theme-text">
                Sinkronisasi Folder SKL PDF Google Drive (Berdasarkan NISN)
              </p>
              {googleConnectedEmail ? (
                <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                  Google Terhubung: {googleConnectedEmail}
                </span>
              ) : (
                onGoogleSignIn && (
                  <GoogleSignInButton
                    onClick={() => void onGoogleSignIn()}
                    label="Hubungkan Google Drive"
                    className="py-1.5 px-3 text-xs"
                  />
                )
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="url"
                value={sklDriveFolderUrl}
                onChange={(e) => setSklDriveFolderUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                data-testid="skl-drive-folder-input"
                className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
              />
              <button
                type="button"
                disabled={syncingDriveSkls || (!sklDriveFolderUrl.trim() && !manualDriveSklText.trim())}
                onClick={() => onSyncDriveSkls && void onSyncDriveSkls(sklDriveFolderUrl, manualDriveSklText)}
                data-testid="sync-drive-skls-btn"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-50 whitespace-nowrap"
              >
                <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
                {syncingDriveSkls ? 'Mencocokkan PDF...' : 'Sinkronkan SKL Drive'}
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium theme-text-secondary mb-1">
                Pemetaan Manual Cepat (Opsional — 1 baris per siswa: <span className="font-mono">NISN, https://drive.google.com/file/d/.../view</span>)
              </label>
              <textarea
                rows={2}
                value={manualDriveSklText}
                onChange={(e) => setManualDriveSklText(e.target.value)}
                placeholder="0081234567, https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view"
                className="w-full px-3 py-2 text-xs font-mono rounded-xl theme-input"
              />
            </div>

            {driveSklResult && (
              <div className="text-xs px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                {driveSklResult.message}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Controls */}
        <form onSubmit={handleSubmit} className="xl:col-span-6 space-y-5">
          {/* 1. Kop Surat Controls */}
          <div className="theme-surface border theme-border rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b theme-border">
              <h3 className="font-editorial text-base font-semibold theme-text">
                1. Kop Surat &amp; Dual Logo ({config.headerLines.length}/6 Baris)
              </h3>
              <button
                type="button"
                onClick={addLine}
                disabled={config.headerLines.length >= 6}
                data-testid="add-kop-line-btn"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg theme-accent-soft theme-accent-text disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Tambah Baris
              </button>
            </div>

            {/* Dual Logo Quick Upload (Left: Provinsi/Kabupaten, Right: Sekolah) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl theme-surface-muted border theme-border">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold theme-text flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 theme-accent-text" aria-hidden="true" />
                    Logo Provinsi / Kab. (Kiri)
                  </span>
                  <label className="inline-flex items-center gap-1 text-[11px] theme-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.showRegionalLogo}
                      onChange={(e) =>
                        mutateConfig((p) => ({ ...p, showRegionalLogo: e.target.checked }))
                      }
                      className="rounded"
                    />
                    Tampil
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <div className="w-12 h-12 rounded-lg border theme-border bg-white flex items-center justify-center overflow-hidden shrink-0 p-1">
                    {school.regionalLogoUrl ? (
                      <img
                        src={school.regionalLogoUrl}
                        alt="Logo Provinsi/Kabupaten"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Landmark className="w-5 h-5 text-slate-400" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {onUploadRegionalLogo && (
                      <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg theme-surface border theme-border theme-text cursor-pointer hover:opacity-85">
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        Unggah
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          data-testid="upload-regional-logo-skl-input"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void onUploadRegionalLogo(file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                    {school.regionalLogoUrl && onRemoveRegionalLogo && (
                      <button
                        type="button"
                        onClick={() => void onRemoveRegionalLogo()}
                        className="px-2 py-1.5 text-[11px] font-semibold rounded-lg text-red-600 theme-surface border theme-border hover:bg-red-50"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold theme-text">Logo Sekolah (Kanan)</span>
                  <label className="inline-flex items-center gap-1 text-[11px] theme-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.showSchoolLogo}
                      onChange={(e) =>
                        mutateConfig((p) => ({ ...p, showSchoolLogo: e.target.checked }))
                      }
                      className="rounded"
                    />
                    Tampil
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <div className="w-12 h-12 rounded-lg border theme-border bg-white flex items-center justify-center overflow-hidden shrink-0 p-1">
                    {school.logoUrl ? (
                      <img
                        src={school.logoUrl}
                        alt="Logo Sekolah"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <ImagePlus className="w-5 h-5 text-slate-400" aria-hidden="true" />
                    )}
                  </div>
                  {onUploadSchoolLogo && (
                    <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg theme-surface border theme-border theme-text cursor-pointer hover:opacity-85">
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      Ganti Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void onUploadSchoolLogo(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>

            {/* Alignment & Logo Position */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <p className="text-xs font-medium theme-text-secondary mb-1.5">Posisi Teks Kop</p>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl theme-surface-muted border theme-border">
                  {(
                    [
                      { id: 'left', label: 'Kiri', icon: AlignLeft },
                      { id: 'center', label: 'Tengah', icon: AlignCenter },
                      { id: 'right', label: 'Kanan', icon: AlignRight },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => mutateConfig((p) => ({ ...p, headerAlign: opt.id }))}
                        className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                          config.headerAlign === opt.id
                            ? 'theme-accent-btn'
                            : 'theme-muted hover:theme-text'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="skl-logo-pos"
                  className="block text-xs font-medium theme-text-secondary mb-1.5"
                >
                  Tata Letak Logo Kop
                </label>
                <select
                  id="skl-logo-pos"
                  value={config.logoPosition}
                  onChange={(e) =>
                    mutateConfig((p) => ({
                      ...p,
                      logoPosition: e.target.value as SklTemplateConfig['logoPosition'],
                    }))
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                >
                  <option value="dual">Dual Logo (Provinsi/Kab. Kiri + Sekolah Kanan)</option>
                  <option value="right">Logo Sekolah di Kanan</option>
                  <option value="left">Logo Sekolah di Kiri</option>
                  <option value="top-center">Logo Sekolah di Atas Tengah</option>
                  <option value="none">Tanpa Logo</option>
                </select>
              </div>
            </div>

            {/* Dynamic Header Lines */}
            <div className="space-y-3">
              {config.headerLines.map((line, index) => (
                <div
                  key={line.id}
                  className="p-3.5 rounded-xl theme-surface-muted border theme-border space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold theme-muted">
                      Baris Kop #{index + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveLine(index, -1)}
                        disabled={index === 0}
                        aria-label={`Pindah baris ${index + 1} ke atas`}
                        className="p-1 rounded-md theme-surface border theme-border theme-muted hover:theme-text disabled:opacity-35"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveLine(index, 1)}
                        disabled={index === config.headerLines.length - 1}
                        aria-label={`Pindah baris ${index + 1} ke bawah`}
                        className="p-1 rounded-md theme-surface border theme-border theme-muted hover:theme-text disabled:opacity-35"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeLine(index)}
                        disabled={config.headerLines.length <= 1}
                        aria-label={`Hapus baris ${index + 1}`}
                        className="p-1 rounded-md theme-surface border theme-border theme-muted hover:text-red-600 disabled:opacity-35"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={line.text}
                    onChange={(e) => updateLine(index, { text: e.target.value })}
                    placeholder={`Isi teks baris ${index + 1}`}
                    aria-label={`Isi teks kop baris ${index + 1}`}
                    className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg theme-input"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] theme-muted flex items-center gap-1.5">
                        <Type className="w-3.5 h-3.5" aria-hidden="true" />
                        Ukuran
                        <input
                          type="number"
                          min={9}
                          max={32}
                          value={line.fontSize}
                          onChange={(e) =>
                            updateLine(index, {
                              fontSize: Math.min(32, Math.max(9, Number(e.target.value) || 12)),
                            })
                          }
                          className="w-16 px-2 py-1 text-xs font-mono rounded-md theme-input text-center"
                        />
                        <span>px</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateLine(index, { bold: !line.bold })}
                        aria-pressed={line.bold}
                        title="Tebal (Bold)"
                        className={`px-2 py-1 rounded-md text-xs font-semibold border transition-colors ${
                          line.bold
                            ? 'theme-accent-btn border-transparent'
                            : 'theme-surface theme-border theme-muted'
                        }`}
                      >
                        <Bold className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateLine(index, { italic: !line.italic })}
                        aria-pressed={Boolean(line.italic)}
                        title="Miring (Italic)"
                        className={`px-2 py-1 rounded-md text-xs font-semibold border transition-colors ${
                          line.italic
                            ? 'theme-accent-btn border-transparent'
                            : 'theme-surface theme-border theme-muted'
                        }`}
                      >
                        <Italic className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateLine(index, { uppercase: !line.uppercase })}
                        aria-pressed={Boolean(line.uppercase)}
                        title="Huruf Kapital (UPPERCASE)"
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                          line.uppercase
                            ? 'theme-accent-btn border-transparent'
                            : 'theme-surface theme-border theme-muted'
                        }`}
                      >
                        AA
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 2. Tipografi, Margin Kertas & Jarak Spasi */}
          <div className="theme-surface border theme-border rounded-2xl p-5 space-y-4">
            <h3 className="font-editorial text-base font-semibold theme-text pb-3 border-b theme-border">
              2. Jenis Font, Margin Kertas &amp; Jarak Spasi
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="skl-font-family" className="block text-xs font-medium theme-text-secondary mb-1">
                  Jenis Font Dokumen SKL
                </label>
                <select
                  id="skl-font-family"
                  data-testid="skl-font-family-select"
                  value={config.fontFamily}
                  onChange={(e) =>
                    mutateConfig((p) => ({ ...p, fontFamily: e.target.value as SklFontFamilyId }))
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                >
                  {SKL_FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="skl-line-height" className="block text-xs font-medium theme-text-secondary mb-1">
                  Jarak Spasi Baris ({config.lineHeight.toFixed(2)})
                </label>
                <div className="flex items-center gap-2.5">
                  <input
                    id="skl-line-height"
                    data-testid="skl-line-height-input"
                    type="range"
                    min={1.15}
                    max={2.2}
                    step={0.05}
                    value={config.lineHeight}
                    onChange={(e) =>
                      mutateConfig((p) => ({
                        ...p,
                        lineHeight: Math.round(Number(e.target.value) * 100) / 100,
                      }))
                    }
                    className="flex-1 accent-blue-600"
                  />
                  <span className="w-12 text-center text-xs font-mono theme-text-secondary theme-surface-muted border theme-border rounded-lg py-1">
                    {config.lineHeight.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium theme-text-secondary mb-2">
                Margin Kertas (milimeter / mm)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(
                  [
                    { key: 'marginTopMm', label: 'Atas (mm)' },
                    { key: 'marginBottomMm', label: 'Bawah (mm)' },
                    { key: 'marginLeftMm', label: 'Kiri (mm)' },
                    { key: 'marginRightMm', label: 'Kanan (mm)' },
                  ] as const
                ).map((m) => (
                  <label key={m.key} className="block">
                    <span className="block text-[11px] theme-muted mb-1">{m.label}</span>
                    <input
                      type="number"
                      min={8}
                      max={40}
                      data-testid={`skl-${m.key}-input`}
                      value={config[m.key]}
                      onChange={(e) =>
                        mutateConfig((p) => ({
                          ...p,
                          [m.key]: Math.min(40, Math.max(8, Number(e.target.value) || 18)),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg theme-input text-center"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Isi SKL Controls */}
          <div className="theme-surface border theme-border rounded-2xl p-5 space-y-4">
            <h3 className="font-editorial text-base font-semibold theme-text pb-3 border-b theme-border">
              3. Redaksi &amp; Tata Letak Isi SKL
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="skl-doc-title" className="block text-xs font-medium theme-text-secondary mb-1">
                  Judul Surat
                </label>
                <input
                  id="skl-doc-title"
                  type="text"
                  value={config.documentTitle}
                  onChange={(e) => mutateConfig((p) => ({ ...p, documentTitle: e.target.value }))}
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                />
              </div>
              <div>
                <label htmlFor="skl-doc-title-size" className="block text-xs font-medium theme-text-secondary mb-1">
                  Ukuran Judul (px)
                </label>
                <input
                  id="skl-doc-title-size"
                  type="number"
                  min={12}
                  max={28}
                  value={config.documentTitleSize}
                  onChange={(e) =>
                    mutateConfig((p) => ({
                      ...p,
                      documentTitleSize: Math.min(28, Math.max(12, Number(e.target.value) || 18)),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono rounded-xl theme-input"
                />
              </div>
            </div>

            <div>
              <label htmlFor="skl-opening" className="block text-xs font-medium theme-text-secondary mb-1">
                Paragraf Pembuka
              </label>
              <textarea
                id="skl-opening"
                rows={3}
                value={config.openingText}
                onChange={(e) => mutateConfig((p) => ({ ...p, openingText: e.target.value }))}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
              />
            </div>

            <div>
              <label htmlFor="skl-decision-intro" className="block text-xs font-medium theme-text-secondary mb-1">
                Kalimat Pengantar Keputusan Kelulusan
              </label>
              <textarea
                id="skl-decision-intro"
                rows={2}
                value={config.decisionIntroText}
                onChange={(e) => mutateConfig((p) => ({ ...p, decisionIntroText: e.target.value }))}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
              />
            </div>

            <div>
              <label htmlFor="skl-closing" className="block text-xs font-medium theme-text-secondary mb-1">
                Paragraf Penutup
              </label>
              <textarea
                id="skl-closing"
                rows={2}
                value={config.closingText}
                onChange={(e) => mutateConfig((p) => ({ ...p, closingText: e.target.value }))}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label htmlFor="skl-body-size" className="block text-xs font-medium theme-text-secondary mb-1">
                  Ukuran Teks Isi (px)
                </label>
                <input
                  id="skl-body-size"
                  type="number"
                  min={11}
                  max={18}
                  value={config.bodyFontSize}
                  onChange={(e) =>
                    mutateConfig((p) => ({
                      ...p,
                      bodyFontSize: Math.min(18, Math.max(11, Number(e.target.value) || 14)),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono rounded-xl theme-input"
                />
              </div>
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs theme-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showAverageScore}
                    onChange={(e) =>
                      mutateConfig((p) => ({ ...p, showAverageScore: e.target.checked }))
                    }
                    className="rounded"
                  />
                  Tampilkan Nilai Rata-Rata
                </label>
                <label className="flex items-center gap-2 text-xs theme-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showStudentPhoto}
                    onChange={(e) =>
                      mutateConfig((p) => ({ ...p, showStudentPhoto: e.target.checked }))
                    }
                    className="rounded"
                  />
                  Tampilkan Pas Foto 3×4 Siswa
                </label>
                <label className="flex items-center gap-2 text-xs theme-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showNotes}
                    onChange={(e) => mutateConfig((p) => ({ ...p, showNotes: e.target.checked }))}
                    className="rounded"
                  />
                  Tampilkan Catatan Akademik
                </label>
              </div>
            </div>
          </div>
        </form>

        {/* Right Column: Sticky Live Preview */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 space-y-3">
          <div className="theme-surface border theme-border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold theme-text">
              <Eye className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              <span>Pratinjau Langsung SKL</span>
            </div>
            <div className="inline-flex p-1 rounded-xl theme-surface-muted border theme-border">
              {(['A4', 'F4'] as PaperSize[]).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setPreviewPaper(size)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors ${
                    previewPaper === size
                      ? 'theme-accent-btn'
                      : 'theme-muted hover:theme-text'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div
            data-testid="skl-live-preview-frame"
            className="rounded-2xl border theme-border theme-surface-muted p-3 overflow-x-auto"
          >
            <div className="min-w-[620px] origin-top-left" style={{ zoom: 0.58 }}>
              <SklDocumentSheet
                school={school}
                student={previewStudent}
                paperSize={previewPaper}
                overrideConfig={config}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
