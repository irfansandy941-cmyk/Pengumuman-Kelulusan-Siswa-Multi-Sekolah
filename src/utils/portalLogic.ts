import type {
  CountdownParts,
  GraduationStatus,
  ParsedImportResult,
  ReleaseState,
  SchoolPublic,
  SchoolStats,
  SklFontFamilyId,
  SklHeaderLine,
  SklTemplateConfig,
  StudentRecord,
  TimezoneCode,
} from '../types/portal';

const TZ_OFFSETS_MINUTES: Record<TimezoneCode, number> = {
  WIB: 7 * 60,
  WITA: 8 * 60,
  WIT: 9 * 60,
};

const TZ_OFFSET_STRINGS: Record<TimezoneCode, string> = {
  WIB: '+07:00',
  WITA: '+08:00',
  WIT: '+09:00',
};

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const SKL_FONT_OPTIONS: {
  id: SklFontFamilyId;
  label: string;
  cssFamily: string;
  jsPdfFont: 'times' | 'helvetica' | 'courier';
}[] = [
  {
    id: 'newsreader',
    label: 'Newsreader (Serif Formal)',
    cssFamily: '"Newsreader", "Times New Roman", Georgia, serif',
    jsPdfFont: 'times',
  },
  {
    id: 'times',
    label: 'Times New Roman (Standar Dinas)',
    cssFamily: '"Times New Roman", Times, Georgia, serif',
    jsPdfFont: 'times',
  },
  {
    id: 'georgia',
    label: 'Georgia (Klasik Akademik)',
    cssFamily: 'Georgia, "Times New Roman", serif',
    jsPdfFont: 'times',
  },
  {
    id: 'merriweather',
    label: 'Merriweather (Editorial)',
    cssFamily: '"Merriweather", Georgia, "Times New Roman", serif',
    jsPdfFont: 'times',
  },
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans (Modern Bersih)',
    cssFamily: '"Plus Jakarta Sans", Arial, Helvetica, sans-serif',
    jsPdfFont: 'helvetica',
  },
  {
    id: 'arial',
    label: 'Arial / Helvetica (Resmi Sans)',
    cssFamily: 'Arial, Helvetica, sans-serif',
    jsPdfFont: 'helvetica',
  },
];

export function getSklFontCss(fontFamily?: SklFontFamilyId): string {
  const found = SKL_FONT_OPTIONS.find((f) => f.id === fontFamily);
  return found ? found.cssFamily : SKL_FONT_OPTIONS[0].cssFamily;
}

export function getSklJsPdfFont(fontFamily?: SklFontFamilyId): 'times' | 'helvetica' | 'courier' {
  const found = SKL_FONT_OPTIONS.find((f) => f.id === fontFamily);
  return found ? found.jsPdfFont : 'times';
}

export function slugifySchoolName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
}

export function getTimezoneOffsetMinutes(tz: TimezoneCode): number {
  return TZ_OFFSETS_MINUTES[tz] ?? 420;
}

/**
 * Mengembalikan timestamp lokal (wall-clock) tanpa offset untuk zona waktu sekolah (WIB/WITA/WIT),
 * contoh: '2026-05-05T10:00:00'. Berguna saat Admin mengklik "Buka Pengumuman Sekarang".
 */
export function getCurrentSchoolLocalIso(tz: TimezoneCode, nowMs: number = Date.now()): string {
  const offsetMs = getTimezoneOffsetMinutes(tz) * 60 * 1000;
  // Mundurkan 60 detik agar waktu rilis langsung dianggap telah tiba tanpa selisih detik clock browser/server
  const shifted = new Date(nowMs + offsetMs - 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
}

export function parseReleaseDateMs(releaseAt: string, tz: TimezoneCode): number {
  const cleaned = String(releaseAt || '').trim();
  if (!cleaned) return 0;

  // If releaseAt already includes an explicit offset or Z, parse directly
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(cleaned)) {
    const parsed = Date.parse(cleaned);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  // Normalize "YYYY-MM-DDTHH:mm" to include seconds and school timezone offset
  const normalized = cleaned.length === 16 ? `${cleaned}:00` : cleaned;
  const withOffset = `${normalized}${TZ_OFFSET_STRINGS[tz] ?? '+07:00'}`;
  const parsed = Date.parse(withOffset);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function splitCountdownMs(remainingMs: number): CountdownParts {
  const safeMs = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds };
}

export function getReleaseState(
  school: Pick<SchoolPublic, 'status' | 'isReleaseLocked' | 'releaseAt' | 'timezone'>,
  nowMs: number = Date.now(),
): ReleaseState {
  const releaseTimestampMs = parseReleaseDateMs(school.releaseAt, school.timezone);

  if (school.status === 'Pending') {
    return {
      canAccess: false,
      reason: 'pending',
      remainingMs: 0,
      countdown: { days: 0, hours: 0, minutes: 0, seconds: 0 },
      releaseTimestampMs,
    };
  }

  if (school.status === 'Suspended') {
    return {
      canAccess: false,
      reason: 'suspended',
      remainingMs: 0,
      countdown: { days: 0, hours: 0, minutes: 0, seconds: 0 },
      releaseTimestampMs,
    };
  }

  if (school.isReleaseLocked) {
    const remainingMs = Math.max(0, releaseTimestampMs - nowMs);
    return {
      canAccess: false,
      reason: 'locked',
      remainingMs,
      countdown: splitCountdownMs(remainingMs),
      releaseTimestampMs,
    };
  }

  if (releaseTimestampMs > nowMs) {
    const remainingMs = releaseTimestampMs - nowMs;
    return {
      canAccess: false,
      reason: 'countdown',
      remainingMs,
      countdown: splitCountdownMs(remainingMs),
      releaseTimestampMs,
    };
  }

  return {
    canAccess: true,
    reason: 'open',
    remainingMs: 0,
    countdown: { days: 0, hours: 0, minutes: 0, seconds: 0 },
    releaseTimestampMs,
  };
}

export function formatIndonesianDate(isoDate: string): string {
  const trimmed = String(isoDate || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return trimmed || '-';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = INDONESIAN_MONTHS[monthIdx] ?? match[2];
  return `${day} ${monthName} ${year}`;
}

export function formatReleaseDisplay(releaseAt: string, tz: TimezoneCode): string {
  const trimmed = String(releaseAt || '').trim();
  const match = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/.exec(trimmed);
  if (!match) return `${trimmed} ${tz}`;
  return `${formatIndonesianDate(match[1])}, pukul ${match[2]} ${tz}`;
}

export function normalizeGraduationStatus(raw: unknown): GraduationStatus {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (s === 'LULUS' || s === 'PASSED' || s === 'L') return 'LULUS';
  if (s === 'TIDAK LULUS' || s === 'TIDAK_LULUS' || s === 'FAILED' || s === 'TL') return 'TIDAK LULUS';
  return 'DITUNDA';
}

export function validateAppsScriptUrl(url: string): { valid: boolean; reason?: string } {
  const trimmed = String(url || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL Web App Google Apps Script tidak boleh kosong.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Format URL tidak valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'URL Apps Script wajib menggunakan protokol HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
  if (!allowedHosts.includes(host)) {
    return {
      valid: false,
      reason: 'Domain URL harus berasal dari script.google.com atau script.googleusercontent.com.',
    };
  }
  if (!parsed.pathname.includes('/exec') && !parsed.pathname.includes('/macros/')) {
    return {
      valid: false,
      reason: 'URL harus mengarah ke endpoint Web App Apps Script (/macros/s/.../exec).',
    };
  }
  return { valid: true };
}

export function validateSafeImageUrl(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/src/assets/')) return true;
  if (/^\/api\/public\/drive-photo\/[a-zA-Z0-9_-]{10,120}$/.test(trimmed)) return true;
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed) &&
    trimmed.length <= 260_000
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateSafeDocumentUrl(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return true;
  if (/^\/api\/public\/drive-skl\/[a-zA-Z0-9_-]{10,120}$/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getPaperDimensionsMm(size: 'A4' | 'F4'): { width: number; height: number; label: string } {
  if (size === 'F4') {
    return { width: 215, height: 330, label: 'F4 / Folio (215 × 330 mm)' };
  }
  return { width: 210, height: 297, label: 'A4 (210 × 297 mm)' };
}

export function verifyStudentCredentials(
  school: SchoolPublic,
  allStudents: StudentRecord[],
  input: { identifier: string; birthDate?: string; examToken?: string },
  nowMs: number = Date.now(),
): {
  ok: boolean;
  reason: 'open' | 'locked' | 'countdown' | 'pending' | 'suspended' | 'invalid_credentials';
  releaseState: ReleaseState;
  student?: StudentRecord;
} {
  const releaseState = getReleaseState(school, nowMs);
  if (!releaseState.canAccess) {
    return {
      ok: false,
      reason: releaseState.reason,
      releaseState,
    };
  }

  const normalizedId = String(input.identifier || '')
    .trim()
    .toLowerCase();
  const normalizedDob = String(input.birthDate || '').trim();
  const normalizedToken = String(input.examToken || '')
    .trim()
    .toLowerCase();

  if (!normalizedId) {
    return { ok: false, reason: 'invalid_credentials', releaseState };
  }

  // Strictly isolate to records belonging to school.schoolId
  const scopedStudents = allStudents.filter((s) => s.schoolId === school.schoolId);
  const candidate = scopedStudents.find(
    (s) =>
      s.nisn.trim().toLowerCase() === normalizedId ||
      (s.nis && s.nis.trim().toLowerCase() === normalizedId),
  );

  if (!candidate) {
    return { ok: false, reason: 'invalid_credentials', releaseState };
  }

  const dobMatches = Boolean(normalizedDob && candidate.birthDate.trim() === normalizedDob);
  const tokenMatches = Boolean(
    normalizedToken && candidate.examToken && candidate.examToken.trim().toLowerCase() === normalizedToken,
  );

  if (school.loginMethod === 'dob' && !dobMatches) {
    return { ok: false, reason: 'invalid_credentials', releaseState };
  }
  if (school.loginMethod === 'token' && !tokenMatches) {
    return { ok: false, reason: 'invalid_credentials', releaseState };
  }
  if (school.loginMethod === 'both' && !dobMatches && !tokenMatches) {
    return { ok: false, reason: 'invalid_credentials', releaseState };
  }

  return {
    ok: true,
    reason: 'open',
    releaseState,
    student: candidate,
  };
}

function pickField(row: Record<string, unknown>, keys: string[]): string {
  const loweredMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    loweredMap.set(k.trim().toLowerCase().replace(/\s+/g, '_'), v);
  }
  for (const key of keys) {
    const val = loweredMap.get(key);
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function normalizeDateInput(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Support DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const d = dmy[1].padStart(2, '0');
    const m = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${m}-${d}`;
  }
  return s;
}

export function parseStudentRowsFromRawObjects(
  rows: Record<string, unknown>[],
  schoolId: string,
): ParsedImportResult {
  const valid: StudentRecord[] = [];
  const errors: { row: number; reason: string }[] = [];
  const seenNisn = new Set<string>();
  const nowIso = new Date().toISOString();

  rows.forEach((rawRow, index) => {
    const rowNum = index + 2; // Header is row 1
    const nisn = pickField(rawRow, ['nisn', 'no_nisn', 'nomor_nisn']);
    const nis = pickField(rawRow, ['nis', 'no_induk', 'nomor_induk']);
    const name = pickField(rawRow, ['nama_lengkap', 'nama', 'name', 'nama_siswa']);
    const className = pickField(rawRow, ['kelas', 'class', 'classname', 'class_name', 'rombel']);
    const major = pickField(rawRow, ['jurusan', 'program_keahlian', 'peminatan', 'major']);
    const birthPlace = pickField(rawRow, ['tempat_lahir', 'birth_place', 'birthplace']);
    const birthDateRaw = pickField(rawRow, ['tanggal_lahir', 'tgl_lahir', 'birth_date', 'birthdate', 'dob']);
    const birthDate = normalizeDateInput(birthDateRaw);
    const examToken = pickField(rawRow, ['token_ujian', 'token', 'password_ujian', 'exam_token', 'examtoken']);
    const statusRaw = pickField(rawRow, ['status_kelulusan', 'status', 'keterangan', 'hasil']);
    const scoreRaw = pickField(rawRow, ['nilai_rata_rata', 'nilai', 'average_score', 'averagescore', 'rata_rata']);
    const sklNumber = pickField(rawRow, ['nomor_skl', 'no_skl', 'skl_number', 'sklnumber']);
    const notes = pickField(rawRow, ['catatan', 'notes', 'pesan']);
    const sklDriveRaw = pickField(rawRow, ['skl_drive_url', 'link_skl_drive', 'link_skl', 'skl_url']);
    const explicitId = pickField(rawRow, ['student_id', 'studentid', 'id']);

    if (!nisn || !/^[a-zA-Z0-9-]{4,20}$/.test(nisn)) {
      errors.push({ row: rowNum, reason: 'NISN wajib diisi (4–20 karakter alfanumerik).' });
      return;
    }
    if (seenNisn.has(nisn.toLowerCase())) {
      errors.push({ row: rowNum, reason: `NISN duplikat (${nisn}) pada berkas impor.` });
      return;
    }
    if (!name || name.length < 2) {
      errors.push({ row: rowNum, reason: `Nama lengkap tidak valid untuk NISN ${nisn}.` });
      return;
    }
    if (!className) {
      errors.push({ row: rowNum, reason: `Kolom kelas wajib diisi untuk ${name}.` });
      return;
    }
    if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      errors.push({
        row: rowNum,
        reason: `Tanggal lahir untuk ${name} harus berformat YYYY-MM-DD atau DD/MM/YYYY.`,
      });
      return;
    }

    let averageScore: number | null = null;
    if (scoreRaw !== '') {
      const parsedScore = Number(scoreRaw.replace(',', '.'));
      if (Number.isNaN(parsedScore) || parsedScore < 0 || parsedScore > 100) {
        errors.push({ row: rowNum, reason: `Nilai rata-rata tidak valid (0–100) untuk ${name}.` });
        return;
      }
      averageScore = Math.round(parsedScore * 100) / 100;
    }

    const sklDriveFileId = sklDriveRaw ? extractGoogleDriveFileId(sklDriveRaw) || '' : '';
    const sklDriveUrl = sklDriveFileId
      ? buildDriveSklUrl(sklDriveFileId, false)
      : sklDriveRaw && validateSafeDocumentUrl(sklDriveRaw)
        ? sklDriveRaw.slice(0, 400)
        : '';

    seenNisn.add(nisn.toLowerCase());
    const safeStudentId = (explicitId || `st-${schoolId}-${nisn}`)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 76);

    valid.push({
      schoolId,
      studentId: safeStudentId,
      nisn: nisn.slice(0, 20),
      nis: nis.slice(0, 24),
      name: name.slice(0, 140),
      className: className.slice(0, 40),
      major: major.slice(0, 80),
      birthPlace: birthPlace.slice(0, 80),
      birthDate,
      examToken: examToken.slice(0, 40),
      status: normalizeGraduationStatus(statusRaw),
      averageScore,
      sklNumber: sklNumber.slice(0, 80),
      notes: notes.slice(0, 400),
      sklDriveFileId: sklDriveFileId || undefined,
      sklDriveUrl: sklDriveUrl || undefined,
      updatedAt: nowIso,
    });
  });

  return { valid, errors };
}

export function computeSchoolStats(students: StudentRecord[]): SchoolStats {
  const total = students.length;
  let lulus = 0;
  let tidakLulus = 0;
  let ditunda = 0;
  for (const s of students) {
    if (s.status === 'LULUS') lulus++;
    else if (s.status === 'TIDAK LULUS') tidakLulus++;
    else ditunda++;
  }
  const passRate = total > 0 ? Math.round((lulus / total) * 1000) / 10 : 0;
  return { total, lulus, tidakLulus, ditunda, passRate };
}

export function getDefaultSklConfig(
  school: Pick<
    SchoolPublic,
    'name' | 'province' | 'address' | 'city' | 'npsn' | 'letterHeaderTitle' | 'letterHeaderSubtitle' | 'signerTitle'
  >,
): SklTemplateConfig {
  const subtitle =
    school.letterHeaderSubtitle ||
    `${school.address ? `${school.address}, ` : ''}${school.city ? `${school.city}, ` : ''}${school.province} · NPSN ${school.npsn}`;

  return {
    headerLines: [
      {
        id: 'line-1',
        text: school.letterHeaderTitle || `PEMERINTAH PROVINSI ${school.province.toUpperCase()}`,
        fontSize: 13,
        bold: true,
        italic: false,
        uppercase: true,
      },
      {
        id: 'line-2',
        text: school.name || 'NAMA SATUAN PENDIDIKAN',
        fontSize: 20,
        bold: true,
        italic: false,
        uppercase: true,
      },
      {
        id: 'line-3',
        text: subtitle,
        fontSize: 11,
        bold: false,
        italic: false,
        uppercase: false,
      },
    ],
    headerAlign: 'center',
    logoPosition: 'dual',
    showRegionalLogo: true,
    showSchoolLogo: true,
    fontFamily: 'newsreader',
    marginTopMm: 18,
    marginBottomMm: 18,
    marginLeftMm: 20,
    marginRightMm: 20,
    lineHeight: 1.5,
    documentTitle: 'SURAT KETERANGAN KELULUSAN',
    documentTitleSize: 18,
    openingText: `Yang bertanda tangan di bawah ini, ${school.signerTitle || 'Kepala Sekolah'} ${school.name} (NPSN ${school.npsn}), menerangkan dengan sesungguhnya bahwa peserta didik di bawah ini:`,
    decisionIntroText:
      'Berdasarkan hasil rapat Dewan Guru serta pemenuhan seluruh kriteria kelulusan satuan pendidikan, peserta didik tersebut dinyatakan:',
    closingText:
      'Demikian Surat Keterangan Kelulusan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.',
    bodyFontSize: 14,
    showAverageScore: true,
    showStudentPhoto: true,
    showNotes: true,
  };
}

export function normalizeSklConfig(
  raw: unknown,
  school: Pick<
    SchoolPublic,
    'name' | 'province' | 'address' | 'city' | 'npsn' | 'letterHeaderTitle' | 'letterHeaderSubtitle' | 'signerTitle'
  >,
): SklTemplateConfig {
  const defaults = getDefaultSklConfig(school);
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<SklTemplateConfig>;

  let headerLines: SklHeaderLine[] = defaults.headerLines;
  if (Array.isArray(obj.headerLines) && obj.headerLines.length > 0) {
    headerLines = obj.headerLines.slice(0, 6).map((line, idx) => ({
      id: typeof line?.id === 'string' && line.id.trim() ? line.id.trim().slice(0, 32) : `line-${idx + 1}`,
      text: String(line?.text ?? '').slice(0, 220),
      fontSize: Math.min(32, Math.max(9, Number(line?.fontSize) || 13)),
      bold: Boolean(line?.bold),
      italic: Boolean(line?.italic),
      uppercase: Boolean(line?.uppercase),
    }));
  }

  const headerAlign =
    obj.headerAlign === 'left' || obj.headerAlign === 'center' || obj.headerAlign === 'right'
      ? obj.headerAlign
      : defaults.headerAlign;

  const logoPosition =
    obj.logoPosition === 'dual' ||
    obj.logoPosition === 'left' ||
    obj.logoPosition === 'right' ||
    obj.logoPosition === 'top-center' ||
    obj.logoPosition === 'none'
      ? obj.logoPosition
      : defaults.logoPosition;

  const validFonts: SklFontFamilyId[] = ['newsreader', 'times', 'georgia', 'jakarta', 'arial', 'merriweather'];
  const fontFamily =
    obj.fontFamily && validFonts.includes(obj.fontFamily) ? obj.fontFamily : defaults.fontFamily;

  const clampMargin = (val: unknown, fallback: number) => {
    const n = Number(val);
    if (Number.isNaN(n) || n <= 0) return fallback;
    return Math.min(45, Math.max(8, Math.round(n)));
  };

  const rawLineHeight = Number(obj.lineHeight);
  const lineHeight =
    !Number.isNaN(rawLineHeight) && rawLineHeight >= 1.0 && rawLineHeight <= 2.4
      ? Math.round(rawLineHeight * 100) / 100
      : defaults.lineHeight;

  return {
    headerLines,
    headerAlign,
    logoPosition,
    showRegionalLogo:
      typeof obj.showRegionalLogo === 'boolean' ? obj.showRegionalLogo : defaults.showRegionalLogo,
    showSchoolLogo:
      typeof obj.showSchoolLogo === 'boolean' ? obj.showSchoolLogo : defaults.showSchoolLogo,
    fontFamily,
    marginTopMm: clampMargin(obj.marginTopMm, defaults.marginTopMm),
    marginBottomMm: clampMargin(obj.marginBottomMm, defaults.marginBottomMm),
    marginLeftMm: clampMargin(obj.marginLeftMm, defaults.marginLeftMm),
    marginRightMm: clampMargin(obj.marginRightMm, defaults.marginRightMm),
    lineHeight,
    documentTitle:
      typeof obj.documentTitle === 'string' && obj.documentTitle.trim()
        ? obj.documentTitle.trim().slice(0, 120)
        : defaults.documentTitle,
    documentTitleSize: Math.min(28, Math.max(12, Number(obj.documentTitleSize) || defaults.documentTitleSize)),
    openingText:
      typeof obj.openingText === 'string' ? obj.openingText.slice(0, 600) : defaults.openingText,
    decisionIntroText:
      typeof obj.decisionIntroText === 'string'
        ? obj.decisionIntroText.slice(0, 500)
        : defaults.decisionIntroText,
    closingText:
      typeof obj.closingText === 'string' ? obj.closingText.slice(0, 500) : defaults.closingText,
    bodyFontSize: Math.min(18, Math.max(11, Number(obj.bodyFontSize) || defaults.bodyFontSize)),
    showAverageScore:
      typeof obj.showAverageScore === 'boolean' ? obj.showAverageScore : defaults.showAverageScore,
    showStudentPhoto:
      typeof obj.showStudentPhoto === 'boolean' ? obj.showStudentPhoto : defaults.showStudentPhoto,
    showNotes: typeof obj.showNotes === 'boolean' ? obj.showNotes : defaults.showNotes,
  };
}

export function extractGoogleDriveFolderId(inputUrl: string): string | null {
  const trimmed = String(inputUrl || '').trim();
  if (!trimmed) return null;
  // Direct ID support (10-120 safe chars)
  if (/^[a-zA-Z0-9_-]{15,120}$/.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') {
      return null;
    }
    const folderMatch = /\/folders\/([a-zA-Z0-9_-]{10,120})/.exec(parsed.pathname);
    if (folderMatch) return folderMatch[1];
    const queryId = parsed.searchParams.get('id');
    if (queryId && /^[a-zA-Z0-9_-]{10,120}$/.test(queryId)) return queryId;
    return null;
  } catch {
    return null;
  }
}

export function extractGoogleSpreadsheetId(inputUrl: string): string | null {
  const trimmed = String(inputUrl || '').trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{20,120}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'docs.google.com' && host !== 'drive.google.com') return null;
    const match = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,120})/.exec(parsed.pathname);
    if (match) return match[1];
    const queryId = parsed.searchParams.get('id');
    if (queryId && /^[a-zA-Z0-9_-]{15,120}$/.test(queryId)) return queryId;
    return null;
  } catch {
    return null;
  }
}

export function extractGoogleDriveFileId(inputUrl: string): string | null {
  const trimmed = String(inputUrl || '').trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{15,120}$/.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') {
      return null;
    }
    const fileMatch = /\/file\/d\/([a-zA-Z0-9_-]{10,120})/.exec(parsed.pathname);
    if (fileMatch) return fileMatch[1];
    const queryId = parsed.searchParams.get('id');
    if (queryId && /^[a-zA-Z0-9_-]{10,120}$/.test(queryId)) return queryId;
    return null;
  } catch {
    return null;
  }
}

export function buildDrivePhotoUrl(fileId: string, useProxy = false): string {
  const clean = String(fileId || '').trim();
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(clean)) return '';
  return useProxy
    ? `/api/public/drive-photo/${clean}`
    : `https://drive.google.com/thumbnail?id=${clean}&sz=w800`;
}

export function buildDriveSklUrl(fileId: string, useProxy = false): string {
  const clean = String(fileId || '').trim();
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(clean)) return '';
  return useProxy
    ? `/api/public/drive-skl/${clean}`
    : `https://drive.google.com/uc?export=download&id=${clean}`;
}

export function extractNisnFromFilename(filename: string): string | null {
  const base = String(filename || '')
    .trim()
    .replace(/\.[a-zA-Z0-9]{2,5}$/, '');
  if (!base) return null;
  // Exact 10-digit Indonesian NISN first, then fallback to 4-20 digit numeric sequence
  const exact10 = /(?:^|[^0-9])(\d{10})(?:$|[^0-9])/.exec(base);
  if (exact10) return exact10[1];
  const numericSeq = /(?:^|[^0-9])(\d{4,20})(?:$|[^0-9])/.exec(base);
  if (numericSeq) return numericSeq[1];
  return null;
}

export interface DrivePhotoEntry {
  fileId: string;
  fileName: string;
}

export function matchDrivePhotosToStudents(
  students: StudentRecord[],
  driveFiles: DrivePhotoEntry[],
  useProxy = false,
): {
  updatedStudents: StudentRecord[];
  matchedCount: number;
  unmatchedFiles: string[];
} {
  const byNisn = new Map<string, DrivePhotoEntry>();
  const usedIds = new Set<string>();

  for (const file of driveFiles) {
    if (!file.fileId || !/^[a-zA-Z0-9_-]{10,120}$/.test(file.fileId)) continue;
    const nisnKey = extractNisnFromFilename(file.fileName);
    if (nisnKey) {
      byNisn.set(nisnKey.toLowerCase(), file);
    }
    // Also index bare filename without extension (for alphanumeric NISN/NIS)
    const bare = file.fileName.trim().replace(/\.[a-zA-Z0-9]{2,5}$/, '').toLowerCase();
    if (bare && !byNisn.has(bare)) {
      byNisn.set(bare, file);
    }
  }

  let matchedCount = 0;
  const nowIso = new Date().toISOString();
  const updatedStudents = students.map((st) => {
    const nisnKey = st.nisn.trim().toLowerCase();
    const nisKey = st.nis.trim().toLowerCase();
    const matched = byNisn.get(nisnKey) || (nisKey ? byNisn.get(nisKey) : undefined);
    if (!matched) return st;
    usedIds.add(matched.fileId);
    matchedCount++;
    return {
      ...st,
      photoUrl: buildDrivePhotoUrl(matched.fileId, useProxy),
      updatedAt: nowIso,
    };
  });

  const unmatchedFiles = driveFiles
    .filter((f) => !usedIds.has(f.fileId))
    .map((f) => f.fileName);

  return { updatedStudents, matchedCount, unmatchedFiles };
}

export function matchDriveSklsToStudents(
  students: StudentRecord[],
  driveFiles: DrivePhotoEntry[],
  useProxy = false,
): {
  updatedStudents: StudentRecord[];
  matchedCount: number;
  unmatchedFiles: string[];
} {
  const byNisn = new Map<string, DrivePhotoEntry>();
  const usedIds = new Set<string>();

  for (const file of driveFiles) {
    if (!file.fileId || !/^[a-zA-Z0-9_-]{10,120}$/.test(file.fileId)) continue;
    const nisnKey = extractNisnFromFilename(file.fileName);
    if (nisnKey) {
      byNisn.set(nisnKey.toLowerCase(), file);
    }
    const bare = file.fileName.trim().replace(/\.[a-zA-Z0-9]{2,5}$/, '').toLowerCase();
    if (bare && !byNisn.has(bare)) {
      byNisn.set(bare, file);
    }
  }

  let matchedCount = 0;
  const nowIso = new Date().toISOString();
  const updatedStudents = students.map((st) => {
    const nisnKey = st.nisn.trim().toLowerCase();
    const nisKey = st.nis.trim().toLowerCase();
    const matched = byNisn.get(nisnKey) || (nisKey ? byNisn.get(nisKey) : undefined);
    if (!matched) return st;
    usedIds.add(matched.fileId);
    matchedCount++;
    return {
      ...st,
      sklDriveFileId: matched.fileId,
      sklDriveUrl: buildDriveSklUrl(matched.fileId, useProxy),
      updatedAt: nowIso,
    };
  });

  const unmatchedFiles = driveFiles
    .filter((f) => !usedIds.has(f.fileId))
    .map((f) => f.fileName);

  return { updatedStudents, matchedCount, unmatchedFiles };
}
