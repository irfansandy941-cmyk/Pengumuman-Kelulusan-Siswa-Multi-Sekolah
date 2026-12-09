import { forwardRef, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  GraduationCap,
  Landmark,
  Printer,
  XCircle,
} from 'lucide-react';
import type { PaperSize, SchoolPublic, SklTemplateConfig, StudentRecord } from '../types/portal';
import {
  formatIndonesianDate,
  getSklFontCss,
  normalizeSklConfig,
  validateSafeImageUrl,
} from '../utils/portalLogic';
import { exportSklElementToPdf } from '../utils/pdfExport';

interface SklDocumentSheetProps {
  school: SchoolPublic;
  student: StudentRecord;
  paperSize?: PaperSize;
  overrideConfig?: SklTemplateConfig;
}

/**
 * Lembar resmi Surat Keterangan Kelulusan (SKL) yang rapi dan bersih untuk cetak A4/F4
 * mendukung Dual Logo (Logo Provinsi/Kabupaten di Kiri, Logo Sekolah di Kanan),
 * jenis font, margin kertas, dan jarak spasi yang dapat diatur penuh.
 */
export const SklDocumentSheet = forwardRef<HTMLElement, SklDocumentSheetProps>(
  function SklDocumentSheet({ school, student, paperSize = 'A4', overrideConfig }, ref) {
    const [logoFailed, setLogoFailed] = useState(false);
    const [regionalLogoFailed, setRegionalLogoFailed] = useState(false);
    const [sigFailed, setSigFailed] = useState(false);
    const [stampFailed, setStampFailed] = useState(false);
    const [photoFailed, setPhotoFailed] = useState(false);

    useEffect(() => {
      setLogoFailed(false);
    }, [school.logoUrl]);

    useEffect(() => {
      setRegionalLogoFailed(false);
    }, [school.regionalLogoUrl]);

    useEffect(() => {
      setSigFailed(false);
    }, [school.principalSignatureUrl]);

    useEffect(() => {
      setStampFailed(false);
    }, [school.schoolStampUrl]);

    useEffect(() => {
      setPhotoFailed(false);
    }, [student.photoUrl]);

    const cfg = normalizeSklConfig(overrideConfig ?? school.sklConfig, school);

    const statusConfig =
      student.status === 'LULUS'
        ? {
            bg: '#f0fdf4',
            border: '#15803d',
            text: '#14532d',
            label: 'LULUS',
            icon: (
              <CheckCircle2
                style={{ width: 22, height: 22, color: '#15803d', flexShrink: 0 }}
                aria-hidden="true"
              />
            ),
            message: school.passMessage,
          }
        : student.status === 'TIDAK LULUS'
          ? {
              bg: '#fef2f2',
              border: '#991b1b',
              text: '#7f1d1d',
              label: 'TIDAK LULUS',
              icon: (
                <XCircle
                  style={{ width: 22, height: 22, color: '#991b1b', flexShrink: 0 }}
                  aria-hidden="true"
                />
              ),
              message: school.failMessage,
            }
          : {
              bg: '#fffbeb',
              border: '#b45309',
              text: '#78350f',
              label: 'DITUNDA',
              icon: (
                <Clock
                  style={{ width: 22, height: 22, color: '#b45309', flexShrink: 0 }}
                  aria-hidden="true"
                />
              ),
              message: school.pendingMessage,
            };

    const sklNumberDisplay =
      student.sklNumber || `${school.letterNumberPrefix || '421/SKL/2026'}/${student.nisn}`;
    const releaseDateStr = school.releaseAt
      ? school.releaseAt.slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    const safeLogoUrl =
      school.logoUrl && validateSafeImageUrl(school.logoUrl) ? school.logoUrl : '';
    const safeRegionalLogoUrl =
      school.regionalLogoUrl && validateSafeImageUrl(school.regionalLogoUrl)
        ? school.regionalLogoUrl
        : '';
    const safeSigUrl =
      school.principalSignatureUrl && validateSafeImageUrl(school.principalSignatureUrl)
        ? school.principalSignatureUrl
        : '';
    const safeStampUrl =
      school.schoolStampUrl && validateSafeImageUrl(school.schoolStampUrl)
        ? school.schoolStampUrl
        : '';
    const safePhotoUrl =
      student.photoUrl && validateSafeImageUrl(student.photoUrl) ? student.photoUrl : '';

    const renderSchoolLogo = () => {
      if (!cfg.showSchoolLogo) return <div className="w-20 h-20 shrink-0" aria-hidden="true" />;
      if (safeLogoUrl && !logoFailed) {
        return (
          <div
            data-testid="skl-school-logo"
            className="w-20 h-20 rounded-md overflow-hidden flex items-center justify-center shrink-0 p-1"
            style={{ backgroundColor: '#ffffff' }}
          >
            <img
              src={safeLogoUrl}
              alt={`Logo resmi ${school.name}`}
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="w-full h-full object-contain"
            />
          </div>
        );
      }
      return (
        <div
          data-testid="skl-school-logo-placeholder"
          className="w-20 h-20 rounded-md flex items-center justify-center shrink-0"
          style={{
            backgroundColor: '#f1f5f9',
            border: '1px solid #cbd5e1',
            color: '#1b365d',
          }}
          aria-label={`Lambang ${school.name}`}
        >
          <GraduationCap className="w-9 h-9" aria-hidden="true" />
        </div>
      );
    };

    const renderRegionalLogo = () => {
      if (!cfg.showRegionalLogo) return <div className="w-20 h-20 shrink-0" aria-hidden="true" />;
      if (safeRegionalLogoUrl && !regionalLogoFailed) {
        return (
          <div
            data-testid="skl-regional-logo"
            className="w-20 h-20 rounded-md overflow-hidden flex items-center justify-center shrink-0 p-1"
            style={{ backgroundColor: '#ffffff' }}
          >
            <img
              src={safeRegionalLogoUrl}
              alt={`Logo Pemerintah Daerah ${school.province || school.city}`}
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              onError={() => setRegionalLogoFailed(true)}
              className="w-full h-full object-contain"
            />
          </div>
        );
      }
      return (
        <div
          data-testid="skl-regional-logo-placeholder"
          className="w-20 h-20 rounded-md flex items-center justify-center shrink-0"
          style={{
            backgroundColor: '#f8fafc',
            border: '1px dashed #cbd5e1',
            color: '#64748b',
          }}
          aria-label="Logo Provinsi/Kabupaten"
        >
          <Landmark className="w-8 h-8" aria-hidden="true" />
        </div>
      );
    };

    // Scale paper margins (mm) nicely to screen pixels (1mm ≈ 2.25px on screen canvas)
    const padTopPx = Math.round(cfg.marginTopMm * 2.25);
    const padBottomPx = Math.round(cfg.marginBottomMm * 2.25);
    const padLeftPx = Math.round(cfg.marginLeftMm * 2.25);
    const padRightPx = Math.round(cfg.marginRightMm * 2.25);

    const kopLayoutClass =
      cfg.logoPosition === 'dual'
        ? 'flex flex-row items-center justify-between gap-4'
        : cfg.logoPosition === 'top-center'
          ? 'flex flex-col items-center gap-3'
          : cfg.logoPosition === 'right'
            ? 'flex flex-row-reverse items-center gap-5'
            : cfg.logoPosition === 'left'
              ? 'flex flex-row items-center gap-5'
              : 'flex flex-col items-stretch';

    const identityRows: { label: string; value: string; bold?: boolean; mono?: boolean }[] = [
      { label: 'Nama Lengkap', value: student.name, bold: true },
      {
        label: 'NISN / NIS',
        value: `${student.nisn}${student.nis ? ` / ${student.nis}` : ''}`,
        mono: true,
      },
      {
        label: 'Tempat, Tanggal Lahir',
        value: `${student.birthPlace ? `${student.birthPlace}, ` : ''}${formatIndonesianDate(student.birthDate)}`,
      },
      {
        label: 'Kelas / Rombel',
        value: `${student.className}${student.major ? ` · ${student.major}` : ''}`,
      },
    ];

    if (cfg.showAverageScore && student.averageScore !== null && student.averageScore !== undefined) {
      identityRows.push({
        label: 'Nilai Rata-Rata Akhir',
        value: student.averageScore.toFixed(2),
        bold: true,
        mono: true,
      });
    }

    return (
      <article
        ref={ref}
        data-testid="skl-document"
        data-paper-size={paperSize}
        className="print-only-sheet rounded-lg shadow-sm"
        style={{
          backgroundColor: '#ffffff',
          color: '#0f172a',
          border: '1px solid #cbd5e1',
          minHeight: paperSize === 'F4' ? '1120px' : '990px',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: getSklFontCss(cfg.fontFamily),
          lineHeight: cfg.lineHeight,
          paddingTop: `${padTopPx}px`,
          paddingBottom: `${padBottomPx}px`,
          paddingLeft: `${padLeftPx}px`,
          paddingRight: `${padRightPx}px`,
        }}
      >
        {/* Kop Surat Resmi: Dual Logo (Kiri = Provinsi/Kabupaten, Kanan = Sekolah) */}
        <header
          data-testid="skl-kop-header"
          data-logo-position={cfg.logoPosition}
          className={`${kopLayoutClass} pb-4`}
          style={{ borderBottom: '3.5px double #0f172a' }}
        >
          {cfg.logoPosition === 'dual' && renderRegionalLogo()}
          {(cfg.logoPosition === 'left' || cfg.logoPosition === 'right' || cfg.logoPosition === 'top-center') &&
            renderSchoolLogo()}

          <div
            className="flex-1 min-w-0 space-y-0.5"
            style={{ textAlign: cfg.headerAlign }}
          >
            {cfg.headerLines.map((line) => (
              <p
                key={line.id}
                style={{
                  fontSize: `${line.fontSize}px`,
                  fontWeight: line.bold ? 700 : 400,
                  fontStyle: line.italic ? 'italic' : 'normal',
                  textTransform: line.uppercase ? 'uppercase' : 'none',
                  lineHeight: Math.max(1.15, Math.min(1.6, cfg.lineHeight - 0.15)),
                  color: '#020617',
                  margin: 0,
                  wordBreak: 'break-word',
                }}
              >
                {line.text || '\u00A0'}
              </p>
            ))}
          </div>

          {cfg.logoPosition === 'dual' && renderSchoolLogo()}
        </header>

        {/* Judul Surat & Nomor */}
        <div className="text-center mt-7 mb-6">
          <h2
            data-testid="skl-document-title"
            className="font-bold tracking-wide inline-block pb-1"
            style={{
              fontSize: `${cfg.documentTitleSize}px`,
              color: '#020617',
              borderBottom: '1.5px solid #0f172a',
              textTransform: 'uppercase',
              lineHeight: 1.25,
            }}
          >
            {cfg.documentTitle}
          </h2>
          <p
            className="mt-1.5 tabular-nums"
            style={{ fontSize: `${Math.max(12, cfg.bodyFontSize - 1)}px`, color: '#334155' }}
          >
            Nomor: {sklNumberDisplay}
          </p>
        </div>

        {/* Paragraf Pembuka */}
        {cfg.openingText.trim() && (
          <p
            className="text-justify"
            style={{
              fontSize: `${cfg.bodyFontSize}px`,
              lineHeight: cfg.lineHeight,
              color: '#0f172a',
            }}
          >
            {cfg.openingText}
          </p>
        )}

        {/* Tabel Identitas Siswa */}
        <table
          className="w-full mt-5 mb-5 border-collapse"
          style={{
            fontSize: `${cfg.bodyFontSize}px`,
            lineHeight: cfg.lineHeight,
            color: '#0f172a',
          }}
        >
          <tbody>
            {identityRows.map((row) => (
              <tr key={row.label}>
                <td
                  className="py-1 align-top whitespace-nowrap"
                  style={{ width: '195px', paddingLeft: '14px', color: '#334155' }}
                >
                  {row.label}
                </td>
                <td className="py-1 align-top text-center" style={{ width: '18px' }}>
                  :
                </td>
                <td
                  className={`py-1 align-top ${row.mono ? 'tabular-nums' : ''}`}
                  style={{
                    fontWeight: row.bold ? 700 : 400,
                    color: '#020617',
                  }}
                >
                  {row.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Pengantar & Kotak Keputusan Kelulusan */}
        <div className="mt-2">
          {cfg.decisionIntroText.trim() && (
            <p
              className="mb-4 text-justify"
              style={{
                fontSize: `${cfg.bodyFontSize}px`,
                lineHeight: cfg.lineHeight,
                color: '#0f172a',
              }}
            >
              {cfg.decisionIntroText}
            </p>
          )}
          <div
            className="rounded-md px-6 py-4 flex items-center justify-center gap-2.5"
            style={{
              backgroundColor: statusConfig.bg,
              border: `1.5px solid ${statusConfig.border}`,
              color: statusConfig.text,
            }}
          >
            {statusConfig.icon}
            <span
              className="font-bold tracking-widest uppercase"
              style={{ fontSize: `${Math.max(18, cfg.bodyFontSize + 6)}px` }}
            >
              {statusConfig.label}
            </span>
          </div>
        </div>

        {/* Pesan Status & Catatan Akademik */}
        {statusConfig.message && (
          <p
            className="mt-5 text-justify"
            style={{
              fontSize: `${cfg.bodyFontSize}px`,
              lineHeight: cfg.lineHeight,
              color: '#1e293b',
            }}
          >
            {statusConfig.message}
          </p>
        )}

        {cfg.showNotes && student.notes && (
          <div
            className="mt-4 px-4 py-3 rounded-md"
            style={{
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: `${Math.max(12, cfg.bodyFontSize - 1)}px`,
              lineHeight: cfg.lineHeight,
              color: '#334155',
            }}
          >
            <span className="font-semibold" style={{ color: '#0f172a' }}>
              Catatan Akademik:{' '}
            </span>
            {student.notes}
          </div>
        )}

        {/* Paragraf Penutup */}
        {cfg.closingText.trim() && (
          <p
            className="mt-5 text-justify"
            style={{
              fontSize: `${cfg.bodyFontSize}px`,
              lineHeight: cfg.lineHeight,
              color: '#0f172a',
            }}
          >
            {cfg.closingText}
          </p>
        )}

        {/* Area Bawah: Pas Foto 3x4 & Pengesahan Kepala Sekolah */}
        <div className="mt-auto pt-10 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-6">
          <div className="shrink-0 pl-2">
            {cfg.showStudentPhoto && safePhotoUrl && !photoFailed && (
              <div
                className="w-24 h-32 overflow-hidden flex items-center justify-center"
                style={{ border: '1px solid #94a3b8', backgroundColor: '#f8fafc' }}
              >
                <img
                  src={safePhotoUrl}
                  alt={`Foto ${student.name}`}
                  crossOrigin={
                    safePhotoUrl.startsWith('https://drive.google.com/') ? undefined : 'anonymous'
                  }
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoFailed(true)}
                  className="w-full h-full object-cover"
                />
              </div>
            )}
          </div>

          <div
            className="w-full sm:w-72"
            style={{
              fontSize: `${cfg.bodyFontSize}px`,
              lineHeight: cfg.lineHeight,
              color: '#0f172a',
            }}
          >
            <p>
              {school.letterCity || school.city}, {formatIndonesianDate(releaseDateStr)}
            </p>
            <p className="mt-0.5">{school.signerTitle || 'Kepala Sekolah'},</p>

            {/* Layer Cap Sekolah + Tanda Tangan Kepala Sekolah */}
            <div
              className="relative my-2 min-h-[76px] flex items-center"
              data-testid="principal-digital-signature"
            >
              {safeStampUrl && !stampFailed && (
                <img
                  src={safeStampUrl}
                  alt={`Cap resmi ${school.name}`}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  onError={() => setStampFailed(true)}
                  data-testid="skl-school-stamp"
                  style={{
                    position: 'absolute',
                    left: '-28px',
                    top: '-4px',
                    width: '82px',
                    height: '82px',
                    objectFit: 'contain',
                    opacity: 0.85,
                    pointerEvents: 'none',
                  }}
                />
              )}

              {safeSigUrl && !sigFailed && (
                <img
                  src={safeSigUrl}
                  alt={`Tanda tangan ${school.principalName || 'Kepala Sekolah'}`}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  onError={() => setSigFailed(true)}
                  className="relative z-10 h-16 max-w-[190px] object-contain object-left"
                />
              )}
            </div>

            <p
              className="font-bold inline-block pb-0.5"
              style={{ color: '#020617', borderBottom: '1px solid #0f172a' }}
            >
              {school.principalName || 'Kepala Sekolah'}
            </p>
            {school.principalNip && (
              <p
                className="mt-1 tabular-nums"
                style={{ fontSize: `${Math.max(11, cfg.bodyFontSize - 2)}px`, color: '#334155' }}
              >
                NIP. {school.principalNip}
              </p>
            )}
          </div>
        </div>
      </article>
    );
  },
);

interface SklDocumentViewProps {
  school: SchoolPublic;
  student: StudentRecord;
  onBack: () => void;
  backLabel?: string;
}

export function SklDocumentView({
  school,
  student,
  onBack,
  backLabel = 'Kembali',
}: SklDocumentViewProps) {
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [downloading, setDownloading] = useState(false);
  const sklRef = useRef<HTMLElement | null>(null);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await exportSklElementToPdf(sklRef.current, school, student, paperSize);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      {/* Action Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4 mb-6 pb-4 border-b theme-border">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium theme-text-secondary hover:theme-text transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          {backLabel}
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex p-1 rounded-xl theme-surface-muted border theme-border">
            {(['A4', 'F4'] as PaperSize[]).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => setPaperSize(size)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  paperSize === size
                    ? 'theme-accent-btn shadow-xs'
                    : 'theme-muted hover:theme-text'
                }`}
              >
                {size}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium theme-text theme-surface border theme-border rounded-xl hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            Cetak
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloading}
            data-testid="download-skl-pdf-btn"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            {downloading ? `Menyiapkan PDF ${paperSize}...` : `Download SKL (${paperSize})`}
          </button>
        </div>
      </div>

      <SklDocumentSheet ref={sklRef} school={school} student={student} paperSize={paperSize} />
    </div>
  );
}
