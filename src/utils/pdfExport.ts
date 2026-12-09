import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type { PaperSize, SchoolPublic, StudentRecord } from '../types/portal';
import {
  computeSchoolStats,
  formatIndonesianDate,
  getPaperDimensionsMm,
  getSklJsPdfFont,
  normalizeSklConfig,
  validateSafeImageUrl,
} from './portalLogic';

function loadImageAsDataUrl(
  url: string,
  format: 'image/png' | 'image/jpeg' = 'image/png',
): Promise<string | null> {
  return new Promise((resolve) => {
    if (!url || !validateSafeImageUrl(url)) {
      resolve(null);
      return;
    }
    if (url.startsWith('data:image/')) {
      resolve(url);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 200;
        canvas.height = img.naturalHeight || 200;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL(format, 0.94));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Mengunduh berkas SKL PDF yang diunggah dari Google Drive tanpa menggunakan window.open
 * agar aman di dalam iframe dan perangkat mobile.
 */
export async function downloadDriveSklPdf(
  student: StudentRecord,
  school: SchoolPublic,
): Promise<boolean> {
  const safeFile = `SKL_${school.slug}_${student.nisn}.pdf`.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileId = (student.sklDriveFileId || '').trim();
  const targetUrl = fileId
    ? `/api/public/drive-skl/${encodeURIComponent(fileId)}`
    : (student.sklDriveUrl || '').trim();

  if (!targetUrl) return false;

  try {
    const resp = await fetch(targetUrl);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error('Berkas Drive tidak dapat diunduh langsung.');
    }
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = safeFile;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    return true;
  } catch {
    // Fallback: direct download anchor pointing to Google Drive export URL
    const directHref = fileId
      ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`
      : student.sklDriveUrl || '';
    if (!directHref) return false;
    const link = document.createElement('a');
    link.href = directHref;
    link.download = safeFile;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return true;
  }
}

/**
 * Mengonversi tampilan DOM Surat Keterangan Kelulusan (SKL) ke file PDF ukuran A4 atau F4
 * menggunakan html2canvas (scale 2x) dan jsPDF dengan menghormati pengaturan margin kertas.
 */
export async function exportSklElementToPdf(
  element: HTMLElement | null,
  school: SchoolPublic,
  student: StudentRecord,
  paperSize: PaperSize = 'A4',
): Promise<void> {
  if (!element) {
    await downloadStudentSklPdf(school, student, paperSize);
    return;
  }

  const dims = getPaperDimensionsMm(paperSize);

  try {
    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: Math.max(element.scrollWidth, 794),
    });

    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [dims.width, dims.height],
    });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    // Element already carries internal padding mapped from cfg margins, so keep tight outer frame
    const outerMargin = 4;
    const maxWidth = pageWidth - outerMargin * 2;
    const maxHeight = pageHeight - outerMargin * 2;

    let renderWidth = maxWidth;
    let renderHeight = (canvas.height * renderWidth) / canvas.width;

    if (renderHeight > maxHeight) {
      renderHeight = maxHeight;
      renderWidth = (canvas.width * renderHeight) / canvas.height;
    }

    const offsetX = (pageWidth - renderWidth) / 2;
    const offsetY = outerMargin;

    pdf.addImage(imgData, 'PNG', offsetX, offsetY, renderWidth, renderHeight, undefined, 'FAST');

    pdf.setProperties({
      title: `SKL ${student.name} - ${school.name} (${paperSize})`,
      subject: `Surat Keterangan Kelulusan (${student.nisn})`,
      author: school.name,
      creator: school.name,
    });

    const safeFile = `SKL_${school.slug}_${student.nisn}_${paperSize}.pdf`.replace(
      /[^a-zA-Z0-9._-]/g,
      '_',
    );
    pdf.save(safeFile);
  } catch (err) {
    console.warn('html2canvas fallback ke vector jsPDF:', err);
    await downloadStudentSklPdf(school, student, paperSize);
  }
}

export async function exportSklElementToA4Pdf(
  element: HTMLElement | null,
  school: SchoolPublic,
  student: StudentRecord,
): Promise<void> {
  return exportSklElementToPdf(element, school, student, 'A4');
}

export async function downloadStudentSklPdf(
  school: SchoolPublic,
  student: StudentRecord,
  paperSize: PaperSize = 'A4',
): Promise<void> {
  const dims = getPaperDimensionsMm(paperSize);
  const cfg = normalizeSklConfig(school.sklConfig, school);
  const pdfFont = getSklJsPdfFont(cfg.fontFamily);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [dims.width, dims.height],
  });

  const pageWidth = dims.width;
  const marginLeft = cfg.marginLeftMm;
  const marginRight = cfg.marginRightMm;
  const contentWidth = pageWidth - marginLeft - marginRight;
  let y = cfg.marginTopMm;
  const lineGapFactor = Math.max(1.15, Math.min(2.2, cfg.lineHeight));

  const [schoolLogoData, regionalLogoData] = await Promise.all([
    cfg.logoPosition !== 'none' && cfg.showSchoolLogo && school.logoUrl
      ? loadImageAsDataUrl(school.logoUrl, 'image/png')
      : Promise.resolve(null),
    cfg.logoPosition === 'dual' && cfg.showRegionalLogo && school.regionalLogoUrl
      ? loadImageAsDataUrl(school.regionalLogoUrl, 'image/png')
      : Promise.resolve(null),
  ]);

  let hasLeftLogo = false;
  let hasRightLogo = false;

  if (cfg.logoPosition === 'dual') {
    if (regionalLogoData) {
      try {
        const imgType = regionalLogoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        doc.addImage(regionalLogoData, imgType, marginLeft, y, 21, 21);
        hasLeftLogo = true;
      } catch {
        // Ignore logo error
      }
    }
    if (schoolLogoData) {
      try {
        const imgType = schoolLogoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        doc.addImage(schoolLogoData, imgType, pageWidth - marginRight - 21, y, 21, 21);
        hasRightLogo = true;
      } catch {
        // Ignore logo error
      }
    }
  } else if (schoolLogoData) {
    try {
      const imgType = schoolLogoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      if (cfg.logoPosition === 'top-center') {
        doc.addImage(schoolLogoData, imgType, pageWidth / 2 - 11, y, 22, 22);
        y += 26;
      } else if (cfg.logoPosition === 'right') {
        doc.addImage(schoolLogoData, imgType, pageWidth - marginRight - 22, y, 22, 22);
        hasRightLogo = true;
      } else if (cfg.logoPosition === 'left') {
        doc.addImage(schoolLogoData, imgType, marginLeft, y, 22, 22);
        hasLeftLogo = true;
      }
    } catch {
      // Proceed cleanly
    }
  }

  const textAreaLeft = hasLeftLogo ? marginLeft + 24 : marginLeft;
  const textAreaRight = hasRightLogo ? pageWidth - marginRight - 24 : pageWidth - marginRight;
  const textAreaWidth = Math.max(60, textAreaRight - textAreaLeft);
  const textAnchorX =
    cfg.headerAlign === 'left'
      ? textAreaLeft
      : cfg.headerAlign === 'right'
        ? textAreaRight
        : (textAreaLeft + textAreaRight) / 2;

  let kopY = y + 4;
  for (const line of cfg.headerLines) {
    const content = line.uppercase ? line.text.toUpperCase() : line.text;
    if (!content.trim()) continue;
    const style =
      line.bold && line.italic
        ? 'bolditalic'
        : line.bold
          ? 'bold'
          : line.italic
            ? 'italic'
            : 'normal';
    doc.setFont(pdfFont, style);
    const ptSize = Math.max(8, Math.min(22, Math.round(line.fontSize * 0.72)));
    doc.setFontSize(ptSize);
    const wrapped = doc.splitTextToSize(content, textAreaWidth);
    doc.text(wrapped, textAnchorX, kopY, { align: cfg.headerAlign });
    kopY += wrapped.length * (ptSize * 0.42 + 1.1);
  }

  y = Math.max(hasLeftLogo || hasRightLogo ? y + 24 : y + 8, kopY + 2);
  doc.setLineWidth(0.8);
  doc.setDrawColor(17, 24, 39);
  doc.line(marginLeft, y, pageWidth - marginRight, y);
  doc.setLineWidth(0.25);
  doc.line(marginLeft, y + 1.3, pageWidth - marginRight, y + 1.3);

  // Document Title
  y += 11;
  doc.setFont(pdfFont, 'bold');
  const titlePt = Math.max(10, Math.min(20, Math.round(cfg.documentTitleSize * 0.72)));
  doc.setFontSize(titlePt);
  const titleUpper = cfg.documentTitle.toUpperCase();
  doc.text(titleUpper, pageWidth / 2, y, { align: 'center' });
  const titleWidth = doc.getTextWidth(titleUpper);
  doc.setLineWidth(0.35);
  doc.line(pageWidth / 2 - titleWidth / 2, y + 1.2, pageWidth / 2 + titleWidth / 2, y + 1.2);

  y += 6.5;
  doc.setFont(pdfFont, 'normal');
  const bodyPt = Math.max(9, Math.min(13, Math.round(cfg.bodyFontSize * 0.78)));
  const bodyLineStep = bodyPt * 0.37 * lineGapFactor;
  doc.setFontSize(bodyPt);
  const sklDisplay =
    student.sklNumber || `${school.letterNumberPrefix || '421/SKL/2026'}/${student.nisn}`;
  doc.text(`Nomor: ${sklDisplay}`, pageWidth / 2, y, { align: 'center' });

  // Opening Paragraph
  y += 10;
  doc.setFontSize(bodyPt);
  if (cfg.openingText.trim()) {
    const openingLines = doc.splitTextToSize(cfg.openingText, contentWidth);
    doc.text(openingLines, marginLeft, y);
    y += openingLines.length * bodyLineStep + 4;
  }

  // Identity Table
  const rows: [string, string][] = [
    ['Nama Lengkap', student.name],
    ['NISN / NIS', `${student.nisn}${student.nis ? ` / ${student.nis}` : ''}`],
    [
      'Tempat, Tanggal Lahir',
      `${student.birthPlace ? `${student.birthPlace}, ` : ''}${formatIndonesianDate(student.birthDate)}`,
    ],
    ['Kelas / Rombel', student.className],
  ];
  if (student.major) {
    rows.push(['Jurusan / Peminatan', student.major]);
  }
  if (cfg.showAverageScore && student.averageScore !== null && student.averageScore !== undefined) {
    rows.push(['Nilai Rata-Rata Akhir', student.averageScore.toFixed(2)]);
  }

  const labelX = marginLeft + 6;
  const colonX = marginLeft + 54;
  const valueX = marginLeft + 58;

  for (const [label, value] of rows) {
    doc.setFont(pdfFont, 'normal');
    doc.text(label, labelX, y);
    doc.text(':', colonX, y);
    doc.setFont(pdfFont, label === 'Nama Lengkap' ? 'bold' : 'normal');
    doc.text(value, valueX, y);
    y += Math.max(6.2, bodyLineStep + 1.2);
  }

  // Decision Statement Box
  y += 4;
  doc.setFont(pdfFont, 'normal');
  if (cfg.decisionIntroText.trim()) {
    const midLines = doc.splitTextToSize(cfg.decisionIntroText, contentWidth);
    doc.text(midLines, marginLeft, y);
    y += midLines.length * bodyLineStep + 4;
  }

  const boxHeight = 16;
  if (student.status === 'LULUS') {
    doc.setDrawColor(20, 83, 45);
    doc.setFillColor(240, 253, 244);
    doc.setTextColor(20, 83, 45);
  } else if (student.status === 'TIDAK LULUS') {
    doc.setDrawColor(153, 27, 27);
    doc.setFillColor(254, 242, 242);
    doc.setTextColor(153, 27, 27);
  } else {
    doc.setDrawColor(146, 64, 14);
    doc.setFillColor(255, 251, 235);
    doc.setTextColor(146, 64, 14);
  }
  doc.setLineWidth(0.5);
  doc.rect(marginLeft, y, contentWidth, boxHeight, 'FD');

  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(15);
  doc.text(student.status, pageWidth / 2, y + 10.5, { align: 'center' });

  doc.setTextColor(17, 24, 39);
  y += boxHeight + 8;

  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(bodyPt);
  const statusMsg =
    student.status === 'LULUS'
      ? school.passMessage
      : student.status === 'TIDAK LULUS'
        ? school.failMessage
        : school.pendingMessage;
  if (statusMsg) {
    const msgLines = doc.splitTextToSize(statusMsg, contentWidth);
    doc.text(msgLines, marginLeft, y);
    y += msgLines.length * bodyLineStep + 3.5;
  }

  if (cfg.showNotes && student.notes) {
    doc.setFont(pdfFont, 'italic');
    const noteLines = doc.splitTextToSize(`Catatan Akademik: ${student.notes}`, contentWidth);
    doc.text(noteLines, marginLeft, y);
    y += noteLines.length * bodyLineStep + 3.5;
  }

  if (cfg.closingText.trim()) {
    doc.setFont(pdfFont, 'normal');
    const closingLines = doc.splitTextToSize(cfg.closingText, contentWidth);
    doc.text(closingLines, marginLeft, y);
    y += closingLines.length * bodyLineStep + 8;
  }

  const photoDataUrl =
    cfg.showStudentPhoto && student.photoUrl
      ? await loadImageAsDataUrl(student.photoUrl, 'image/jpeg')
      : null;
  if (photoDataUrl) {
    try {
      const photoType = photoDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.3);
      doc.rect(marginLeft + 6, y + 2, 27, 36);
      doc.addImage(photoDataUrl, photoType, marginLeft + 6.5, y + 2.5, 26, 35);
    } catch {
      // Ignore photo error
    }
  }

  const sigX = pageWidth - marginRight - 66;
  const releaseDateStr = school.releaseAt
    ? school.releaseAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(bodyPt);
  doc.text(`${school.letterCity || school.city}, ${formatIndonesianDate(releaseDateStr)}`, sigX, y);
  y += 5.5;
  doc.text(`${school.signerTitle || 'Kepala Sekolah'},`, sigX, y);

  const [signatureDataUrl, stampDataUrl] = await Promise.all([
    school.principalSignatureUrl
      ? loadImageAsDataUrl(school.principalSignatureUrl, 'image/png')
      : Promise.resolve(null),
    school.schoolStampUrl
      ? loadImageAsDataUrl(school.schoolStampUrl, 'image/png')
      : Promise.resolve(null),
  ]);

  if (stampDataUrl) {
    try {
      const stampType = stampDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(stampDataUrl, stampType, sigX - 16, y + 1, 24, 24);
    } catch {
      // Fallback gracefully
    }
  }

  if (signatureDataUrl) {
    try {
      const sigType = signatureDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(signatureDataUrl, sigType, sigX, y + 2, 42, 18);
    } catch {
      // Fallback gracefully
    }
  }
  y += 24;

  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(bodyPt);
  doc.text(school.principalName || 'Kepala Sekolah', sigX, y);
  if (school.principalNip) {
    y += 5;
    doc.setFont(pdfFont, 'normal');
    doc.text(`NIP. ${school.principalNip}`, sigX, y);
  }

  const safeFile = `SKL_${school.slug}_${student.nisn}_${paperSize}.pdf`.replace(
    /[^a-zA-Z0-9._-]/g,
    '_',
  );
  doc.save(safeFile);
}

export function downloadSchoolRecapPdf(school: SchoolPublic, students: StudentRecord[]): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const stats = computeSchoolStats(students);
  const pageWidth = 210;
  const marginX = 16;
  let y = 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`REKAPITULASI KELULUSAN — ${school.name.toUpperCase()}`, pageWidth / 2, y, {
    align: 'center',
  });
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `NPSN: ${school.npsn} · Jenjang: ${school.jenjang} · ${school.city}, ${school.province} · Total: ${stats.total} (Lulus: ${stats.lulus}, Tidak Lulus: ${stats.tidakLulus}, Ditunda: ${stats.ditunda})`,
    pageWidth / 2,
    y,
    { align: 'center' },
  );

  y += 8;
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  const drawHeader = (currentY: number) => {
    doc.setFillColor(243, 244, 246);
    doc.rect(marginX, currentY - 4.5, pageWidth - marginX * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('No', marginX + 2, currentY);
    doc.text('NISN', marginX + 12, currentY);
    doc.text('Nama Lengkap', marginX + 40, currentY);
    doc.text('Kelas', marginX + 106, currentY);
    doc.text('Nilai', marginX + 132, currentY);
    doc.text('Status', marginX + 148, currentY);
  };

  drawHeader(y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  students.forEach((st, idx) => {
    if (y > 276) {
      doc.addPage();
      y = 20;
      drawHeader(y);
      y += 7;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
    }
    doc.text(String(idx + 1), marginX + 2, y);
    doc.text(st.nisn, marginX + 12, y);
    doc.text(st.name.slice(0, 34), marginX + 40, y);
    doc.text(st.className.slice(0, 14), marginX + 106, y);
    doc.text(st.averageScore !== null ? st.averageScore.toFixed(1) : '-', marginX + 132, y);
    doc.text(st.status, marginX + 148, y);
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.15);
    doc.line(marginX, y + 2, pageWidth - marginX, y + 2);
    y += 6.5;
  });

  const safeFile = `Rekap_Kelulusan_${school.slug}.pdf`.replace(/[^a-zA-Z0-9._-]/g, '_');
  doc.save(safeFile);
}

export function exportStudentsToXlsx(school: SchoolPublic, students: StudentRecord[]): void {
  const rows = students.map((st) => ({
    school_id: school.schoolId,
    student_id: st.studentId,
    nisn: st.nisn,
    nis: st.nis,
    nama_lengkap: st.name,
    kelas: st.className,
    jurusan: st.major,
    tempat_lahir: st.birthPlace,
    tanggal_lahir: st.birthDate,
    token_ujian: st.examToken,
    status_kelulusan: st.status,
    nilai_rata_rata: st.averageScore ?? '',
    nomor_skl: st.sklNumber,
    catatan: st.notes,
    skl_drive_url: st.sklDriveUrl || '',
    updated_at: st.updatedAt,
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Students');
  const safeFile = `Data_Kelulusan_${school.slug}.xlsx`.replace(/[^a-zA-Z0-9._-]/g, '_');
  XLSX.writeFile(workbook, safeFile);
}

export function downloadStudentImportTemplateXlsx(schoolId: string): void {
  const sampleRows = [
    {
      school_id: schoolId,
      nisn: '0081234599',
      nis: '23241099',
      nama_lengkap: 'Contoh Nama Siswa',
      kelas: 'XII IPA 1',
      jurusan: 'MIPA',
      tempat_lahir: 'Jakarta',
      tanggal_lahir: '2008-05-14',
      token_ujian: 'TOKEN-099',
      status_kelulusan: 'LULUS',
      nilai_rata_rata: 90.5,
      nomor_skl: '421.3/099/SKL/2026',
      catatan: 'Selamat menempuh pendidikan selanjutnya.',
      skl_drive_url: '',
    },
  ];
  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Students');
  XLSX.writeFile(workbook, `Template_Import_Siswa_${schoolId}.xlsx`);
}
