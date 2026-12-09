import { useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  CloudDownload,
  Download,
  FileText,
  User,
  XCircle,
} from 'lucide-react';
import type { PaperSize, SchoolPublic, StudentRecord } from '../types/portal';
import { formatIndonesianDate, validateSafeImageUrl } from '../utils/portalLogic';
import { downloadDriveSklPdf, exportSklElementToPdf } from '../utils/pdfExport';
import { SchoolCrest } from './SchoolCrest';
import { SklDocumentSheet } from './SklDocumentView';

interface StudentGraduationResultViewProps {
  school: SchoolPublic;
  student: StudentRecord;
  onBack: () => void;
}

export function StudentGraduationResultView({
  school,
  student,
  onBack,
}: StudentGraduationResultViewProps) {
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [downloading, setDownloading] = useState(false);
  const [downloadingDrive, setDownloadingDrive] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const hiddenSklRef = useRef<HTMLElement | null>(null);

  const safePhotoUrl =
    student.photoUrl && validateSafeImageUrl(student.photoUrl) ? student.photoUrl : '';
  const sklNumberDisplay =
    student.sklNumber || `${school.letterNumberPrefix || '421/SKL/2026'}/${student.nisn}`;

  const isDriveSklMode = school.sklMode === 'drive';
  const hasDriveSklFile = Boolean(student.sklDriveFileId || student.sklDriveUrl);

  const statusMeta =
    student.status === 'LULUS'
      ? {
          title: 'DINYATAKAN LULUS',
          badgeClass:
            'border-emerald-600/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
          icon: <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />,
          message: school.passMessage,
        }
      : student.status === 'TIDAK LULUS'
        ? {
            title: 'DINYATAKAN TIDAK LULUS',
            badgeClass: 'border-red-600/35 bg-red-500/10 text-red-800 dark:text-red-300',
            icon: <XCircle className="w-7 h-7 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />,
            message: school.failMessage,
          }
        : {
            title: 'PENGUMUMAN DITUNDA',
            badgeClass: 'border-amber-600/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
            icon: <Clock className="w-7 h-7 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />,
            message: school.pendingMessage,
          };

  const handleDownloadSkl = async () => {
    setDownloading(true);
    try {
      await exportSklElementToPdf(hiddenSklRef.current, school, student, paperSize);
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadDriveSkl = async () => {
    setDownloadingDrive(true);
    try {
      await downloadDriveSklPdf(student, school);
    } finally {
      setDownloadingDrive(false);
    }
  };

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
      {/* Top Action Bar */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          data-testid="student-back-to-login-btn"
          className="inline-flex items-center gap-2 text-sm font-medium theme-text-secondary hover:theme-text transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Kembali ke Login
        </button>
        <span className="text-xs font-mono theme-muted tabular-nums">
          NPSN {school.npsn}
        </span>
      </div>

      {/* Clean Dignified Graduation Announcement Card (Photo + Identity -> Status -> Download SKL) */}
      <section
        data-testid="student-graduation-result-card"
        className="theme-surface border theme-border rounded-3xl shadow-sm overflow-hidden"
      >
        {/* School Identity Header */}
        <div className="px-6 sm:px-8 py-6 border-b theme-border theme-surface-muted/60 flex items-center gap-4">
          <SchoolCrest logoUrl={school.logoUrl} schoolName={school.name} size="md" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider theme-muted">
              Pengumuman Resmi Kelulusan · {school.jenjang}
            </p>
            <h1 className="font-editorial text-xl sm:text-2xl font-semibold theme-text truncate mt-0.5">
              {school.name}
            </h1>
            <p className="text-xs theme-text-secondary truncate">
              {school.city}, {school.province}
            </p>
          </div>
        </div>

        {/* 1. Foto & Data Siswa */}
        <div className="p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row gap-6 sm:gap-8 items-center sm:items-start">
            {/* 3:4 Portrait Student Photo */}
            <div className="shrink-0 flex flex-col items-center">
              <div
                data-testid="student-result-photo"
                className="w-36 h-48 sm:w-40 sm:h-52 rounded-2xl overflow-hidden border theme-border theme-surface-muted flex items-center justify-center shadow-xs"
              >
                {safePhotoUrl && !photoFailed ? (
                  <img
                    src={safePhotoUrl}
                    alt={`Foto ${student.name}`}
                    onError={() => setPhotoFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-center px-3 theme-muted">
                    <User className="w-12 h-12 opacity-60" aria-hidden="true" />
                    <span className="mt-2 text-[11px] font-medium">Foto Siswa</span>
                  </div>
                )}
              </div>
            </div>

            {/* Structured Student Identity Data */}
            <div className="flex-1 w-full min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider theme-accent-text">
                Identitas Peserta Didik
              </p>
              <h2 className="font-editorial text-2xl sm:text-[26px] font-bold theme-text mt-1 leading-snug">
                {student.name}
              </h2>

              <dl className="mt-4 divide-y theme-border border-y theme-border text-sm">
                <div className="py-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1">
                  <dt className="sm:col-span-2 theme-muted text-xs sm:text-sm">NISN / NIS</dt>
                  <dd className="sm:col-span-3 font-mono font-medium theme-text tabular-nums">
                    {student.nisn}
                    {student.nis ? ` / ${student.nis}` : ''}
                  </dd>
                </div>
                <div className="py-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1">
                  <dt className="sm:col-span-2 theme-muted text-xs sm:text-sm">
                    Tempat, Tanggal Lahir
                  </dt>
                  <dd className="sm:col-span-3 theme-text">
                    {student.birthPlace ? `${student.birthPlace}, ` : ''}
                    {formatIndonesianDate(student.birthDate)}
                  </dd>
                </div>
                <div className="py-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1">
                  <dt className="sm:col-span-2 theme-muted text-xs sm:text-sm">Kelas / Jurusan</dt>
                  <dd className="sm:col-span-3 theme-text">
                    {student.className}
                    {student.major ? ` · ${student.major}` : ''}
                  </dd>
                </div>
                {student.averageScore !== null && student.averageScore !== undefined && (
                  <div className="py-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1">
                    <dt className="sm:col-span-2 theme-muted text-xs sm:text-sm">
                      Nilai Rata-Rata
                    </dt>
                    <dd className="sm:col-span-3 font-mono font-semibold theme-text tabular-nums">
                      {student.averageScore.toFixed(2)}
                    </dd>
                  </div>
                )}
                <div className="py-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1">
                  <dt className="sm:col-span-2 theme-muted text-xs sm:text-sm">Nomor SKL</dt>
                  <dd className="sm:col-span-3 font-mono text-xs sm:text-sm theme-text tabular-nums break-all">
                    {sklNumberDisplay}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* 2. Status Kelulusan */}
          <div className="mt-7 pt-6 border-t theme-border">
            <p className="text-xs font-semibold uppercase tracking-wider theme-muted text-center mb-3">
              Keputusan Rapat Dewan Guru · Status Kelulusan
            </p>
            <div
              data-testid="graduation-status-banner"
              className={`rounded-2xl border-2 px-6 py-5 flex items-center justify-center gap-3 text-center ${statusMeta.badgeClass}`}
            >
              {statusMeta.icon}
              <span className="font-editorial text-2xl sm:text-3xl font-bold tracking-wide">
                {statusMeta.title}
              </span>
            </div>

            {statusMeta.message && (
              <p className="mt-4 text-sm theme-text-secondary text-center leading-relaxed max-w-2xl mx-auto">
                {statusMeta.message}
              </p>
            )}

            {student.notes && (
              <div className="mt-4 p-4 rounded-xl theme-surface-muted border theme-border text-sm theme-text-secondary">
                <span className="font-semibold theme-text">Catatan Sekolah: </span>
                {student.notes}
              </div>
            )}
          </div>
        </div>

        {/* 3. Bottom Bar: Download SKL (Mode Otomatis A4/F4 atau Mode Upload Google Drive) */}
        <div className="px-6 sm:px-8 py-5 border-t theme-border theme-surface-muted/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold theme-text">
              <FileText className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              <span>Surat Keterangan Kelulusan (SKL) Resmi</span>
            </div>
            <p className="text-xs theme-muted mt-0.5">
              {isDriveSklMode && hasDriveSklFile
                ? 'Unduh berkas SKL PDF resmi sekolah langsung dari arsip Google Drive.'
                : 'Pilih ukuran kertas cetak lalu unduh dokumen SKL berformat PDF.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isDriveSklMode && hasDriveSklFile ? (
              <button
                type="button"
                onClick={handleDownloadDriveSkl}
                disabled={downloadingDrive}
                data-testid="download-drive-skl-btn"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors whitespace-nowrap shadow-xs"
              >
                <CloudDownload className="w-4 h-4" aria-hidden="true" />
                {downloadingDrive ? 'Mengunduh SKL Drive...' : 'Download SKL Resmi (PDF Drive)'}
              </button>
            ) : (
              <>
                <div
                  role="radiogroup"
                  aria-label="Pilih ukuran kertas SKL"
                  className="inline-flex p-1 rounded-xl theme-surface border theme-border"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paperSize === 'A4'}
                    data-testid="paper-size-a4"
                    onClick={() => setPaperSize('A4')}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      paperSize === 'A4'
                        ? 'theme-accent-btn shadow-xs'
                        : 'theme-muted hover:theme-text'
                    }`}
                  >
                    A4 <span className="opacity-75 font-normal">(210×297 mm)</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paperSize === 'F4'}
                    data-testid="paper-size-f4"
                    onClick={() => setPaperSize('F4')}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      paperSize === 'F4'
                        ? 'theme-accent-btn shadow-xs'
                        : 'theme-muted hover:theme-text'
                    }`}
                  >
                    F4 <span className="opacity-75 font-normal">(215×330 mm)</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadSkl}
                  disabled={downloading}
                  data-testid="download-skl-pdf-btn"
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors whitespace-nowrap shadow-xs"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  {downloading ? `Menyiapkan PDF ${paperSize}...` : `Download SKL (${paperSize})`}
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Off-screen SKL sheet rendered strictly for crisp html2canvas + jsPDF export */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] top-0 w-[794px] opacity-100"
      >
        <SklDocumentSheet
          ref={hiddenSklRef}
          school={school}
          student={student}
          paperSize={paperSize}
        />
      </div>
    </main>
  );
}
