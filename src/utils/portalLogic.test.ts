import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSchoolStats,
  extractGoogleDriveFileId,
  extractGoogleDriveFolderId,
  extractGoogleSpreadsheetId,
  extractNisnFromFilename,
  formatIndonesianDate,
  getCurrentSchoolLocalIso,
  getDefaultSklConfig,
  getPaperDimensionsMm,
  getReleaseState,
  matchDrivePhotosToStudents,
  matchDriveSklsToStudents,
  normalizeSklConfig,
  parseReleaseDateMs,
  parseStudentRowsFromRawObjects,
  slugifySchoolName,
  validateAppsScriptUrl,
  validateSafeDocumentUrl,
  validateSafeImageUrl,
  verifyStudentCredentials,
} from './portalLogic';
import type { SchoolPublic, StudentRecord } from '../types/portal';

const baseSchool: SchoolPublic = {
  schoolId: 'sch-alpha',
  slug: 'sman-1-alpha',
  name: 'SMA Negeri 1 Alpha',
  jenjang: 'SMA/MA',
  npsn: '20100001',
  address: 'Jl. Merdeka No. 1',
  city: 'Jakarta Pusat',
  province: 'DKI Jakarta',
  principalName: 'Drs. Budi Santoso, M.Pd.',
  principalNip: '197001011995121001',
  logoUrl: '',
  status: 'Approved',
  timezone: 'WIB',
  releaseAt: '2026-05-05T10:00:00',
  isReleaseLocked: false,
  loginMethod: 'both',
  letterHeaderTitle: 'PEMERINTAH PROVINSI DKI JAKARTA',
  letterHeaderSubtitle: 'DINAS PENDIDIKAN - SMA NEGERI 1 ALPHA',
  letterNumberPrefix: '421.3/SKL/2026',
  letterCity: 'Jakarta',
  signerTitle: 'Kepala Sekolah',
  passMessage: 'Selamat atas kelulusan Anda.',
  failMessage: 'Mohon menghubungi pihak sekolah.',
  pendingMessage: 'Pengumuman Anda sedang dalam proses verifikasi.',
  syncStatus: 'Synced',
  lastSyncAt: '2026-05-05T08:00:00.000Z',
  ownerUid: 'uid-alpha',
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-05-05T08:00:00.000Z',
};

const sampleStudents: StudentRecord[] = [
  {
    schoolId: 'sch-alpha',
    studentId: 'st-1',
    nisn: '0081234501',
    nis: '23241001',
    name: 'Alya Putri',
    className: 'XII IPA 1',
    major: 'MIPA',
    birthPlace: 'Jakarta',
    birthDate: '2008-05-14',
    examToken: 'ALPHA-101',
    status: 'LULUS',
    averageScore: 91.4,
    sklNumber: '421.3/001/SKL/2026',
    notes: 'Berprestasi',
    updatedAt: '2026-05-05T08:00:00.000Z',
  },
  {
    schoolId: 'sch-beta',
    studentId: 'st-2',
    nisn: '0089999999',
    nis: '23249999',
    name: 'Siswa Sekolah Lain',
    className: 'XII TKJ 1',
    major: 'TKJ',
    birthPlace: 'Bandung',
    birthDate: '2008-03-10',
    examToken: 'BETA-999',
    status: 'LULUS',
    averageScore: 88.0,
    sklNumber: '421.5/999/SKL/2026',
    notes: '',
    updatedAt: '2026-05-05T08:00:00.000Z',
  },
];

test('slugifySchoolName generates clean lowercase URL slugs', () => {
  assert.equal(slugifySchoolName('SMA Negeri 1 Nusantara (Jakarta)'), 'sma-negeri-1-nusantara-jakarta');
});

test('timezone release calculation differentiates WIB, WITA, and WIT accurately', () => {
  const wibMs = parseReleaseDateMs('2026-05-05T10:00:00', 'WIB');
  const witaMs = parseReleaseDateMs('2026-05-05T10:00:00', 'WITA');
  const witMs = parseReleaseDateMs('2026-05-05T10:00:00', 'WIT');
  assert.equal(wibMs - witaMs, 3600 * 1000);
  assert.equal(witaMs - witMs, 3600 * 1000);
});

test('getReleaseState blocks Pending, Suspended, Locked, and Future countdown schools', () => {
  const openTime = Date.parse('2026-05-05T03:05:00Z'); // 10:05 WIB
  const beforeTime = Date.parse('2026-05-04T03:00:00Z'); // 24 hours before 10:00 WIB

  assert.equal(getReleaseState({ ...baseSchool, status: 'Pending' }, openTime).reason, 'pending');
  assert.equal(getReleaseState({ ...baseSchool, status: 'Suspended' }, openTime).reason, 'suspended');
  assert.equal(getReleaseState({ ...baseSchool, isReleaseLocked: true }, openTime).reason, 'locked');

  const countdownState = getReleaseState(baseSchool, beforeTime);
  assert.equal(countdownState.canAccess, false);
  assert.equal(countdownState.reason, 'countdown');
  assert.equal(countdownState.countdown.days, 1);
  assert.equal(countdownState.countdown.hours, 0);

  const openState = getReleaseState(baseSchool, openTime);
  assert.equal(openState.canAccess, true);
  assert.equal(openState.reason, 'open');
});

test('verifyStudentCredentials strictly isolates tenants by schoolId and checks login method', () => {
  const openTime = Date.parse('2026-05-05T04:00:00Z');

  // Valid login via NISN + DOB
  const okDob = verifyStudentCredentials(
    baseSchool,
    sampleStudents,
    { identifier: '0081234501', birthDate: '2008-05-14' },
    openTime,
  );
  assert.equal(okDob.ok, true);
  assert.equal(okDob.student?.name, 'Alya Putri');

  // Valid login via NIS + Exam Token
  const okToken = verifyStudentCredentials(
    baseSchool,
    sampleStudents,
    { identifier: '23241001', examToken: 'alpha-101' },
    openTime,
  );
  assert.equal(okToken.ok, true);

  // Cross-tenant attempt MUST fail even with exact valid credentials of another school
  const crossTenant = verifyStudentCredentials(
    baseSchool,
    sampleStudents,
    { identifier: '0089999999', birthDate: '2008-03-10', examToken: 'BETA-999' },
    openTime,
  );
  assert.equal(crossTenant.ok, false);
  assert.equal(crossTenant.student, undefined);

  // Locked school MUST reject even with correct credentials
  const lockedAttempt = verifyStudentCredentials(
    { ...baseSchool, isReleaseLocked: true },
    sampleStudents,
    { identifier: '0081234501', birthDate: '2008-05-14' },
    openTime,
  );
  assert.equal(lockedAttempt.ok, false);
  assert.equal(lockedAttempt.reason, 'locked');
});

test('validateAppsScriptUrl blocks non-HTTPS and SSRF hosts while allowing Apps Script exec URLs', () => {
  assert.equal(
    validateAppsScriptUrl('https://script.google.com/macros/s/AKfycbx123456/exec').valid,
    true,
  );
  assert.equal(validateAppsScriptUrl('http://127.0.0.1:8080/macros/s/abc/exec').valid, false);
  assert.equal(validateAppsScriptUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateAppsScriptUrl('https://evil.example.com/macros/s/abc/exec').valid, false);
  assert.equal(validateSafeImageUrl('javascript:alert(1)'), false);
  assert.equal(validateSafeImageUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(validateSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(validateSafeImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(validateSafeImageUrl('/src/assets/images/crest.jpg'), true);
});

test('parseStudentRowsFromRawObjects validates, deduplicates, and scopes schoolId', () => {
  const result = parseStudentRowsFromRawObjects(
    [
      {
        nisn: '0081112223',
        nama_lengkap: 'Raka Pratama',
        kelas: 'XII IPS 2',
        tanggal_lahir: '14/05/2008',
        status_kelulusan: 'lulus',
        nilai_rata_rata: '89,5',
      },
      {
        nisn: '0081112223', // duplicate
        nama_lengkap: 'Duplikat',
        kelas: 'XII IPS 2',
        tanggal_lahir: '2008-05-14',
        status_kelulusan: 'LULUS',
      },
      {
        nisn: '12', // too short
        nama_lengkap: 'Invalid NISN',
        kelas: 'XII IPA 1',
        tanggal_lahir: '2008-01-01',
        status_kelulusan: 'LULUS',
      },
    ],
    'sch-alpha',
  );

  assert.equal(result.valid.length, 1);
  assert.equal(result.valid[0].schoolId, 'sch-alpha');
  assert.equal(result.valid[0].birthDate, '2008-05-14');
  assert.equal(result.valid[0].averageScore, 89.5);
  assert.equal(result.errors.length, 2);
});

test('computeSchoolStats and formatIndonesianDate produce accurate outputs', () => {
  const stats = computeSchoolStats([
    ...sampleStudents,
    { ...sampleStudents[0], studentId: 'st-3', status: 'TIDAK LULUS' },
    { ...sampleStudents[0], studentId: 'st-4', status: 'DITUNDA' },
  ]);
  assert.equal(stats.total, 4);
  assert.equal(stats.lulus, 2);
  assert.equal(stats.tidakLulus, 1);
  assert.equal(stats.ditunda, 1);
  assert.equal(stats.passRate, 50);
  assert.equal(formatIndonesianDate('2026-05-05'), '5 Mei 2026');
});

test('getPaperDimensionsMm returns exact A4 and F4 dimensions in millimeters', () => {
  const a4 = getPaperDimensionsMm('A4');
  const f4 = getPaperDimensionsMm('F4');
  assert.equal(a4.width, 210);
  assert.equal(a4.height, 297);
  assert.equal(f4.width, 215);
  assert.equal(f4.height, 330);
});

test('validateSafeImageUrl allows compressed device uploads up to 260KB and rejects oversized data URIs', () => {
  const validPng = `data:image/png;base64,${'A'.repeat(180_000)}`;
  const oversizedPng = `data:image/png;base64,${'A'.repeat(270_000)}`;
  assert.equal(validateSafeImageUrl(validPng), true);
  assert.equal(validateSafeImageUrl(oversizedPng), false);
  assert.equal(validateSafeImageUrl('/api/public/drive-photo/1AbCdEfGhIjKlMnOpQrStUv'), true);
  assert.equal(validateSafeImageUrl('/api/public/drive-photo/../secret'), false);
});

test('extractGoogleDriveFolderId and extractGoogleDriveFileId parse Drive links safely and reject untrusted hosts', () => {
  assert.equal(
    extractGoogleDriveFolderId('https://drive.google.com/drive/folders/1aBcDeFgHiJkLmNoPqRsTuVwXyZ?usp=sharing'),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ',
  );
  assert.equal(
    extractGoogleDriveFolderId('https://drive.google.com/drive/u/0/folders/1FolderIdExample987654321'),
    '1FolderIdExample987654321',
  );
  assert.equal(extractGoogleDriveFolderId('https://evil.com/drive/folders/1aBcDeFgHiJkLmNo'), null);
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/file/d/1FileIdExample987654321/view?usp=drive_link'),
    '1FileIdExample987654321',
  );
});

test('extractNisnFromFilename and matchDrivePhotosToStudents map Drive photos accurately by NISN', () => {
  assert.equal(extractNisnFromFilename('0081234501.jpg'), '0081234501');
  assert.equal(extractNisnFromFilename('0081234501_Alya_Putri.png'), '0081234501');
  assert.equal(extractNisnFromFilename('foto_tanpa_angka.jpg'), null);

  const result = matchDrivePhotosToStudents(
    [sampleStudents[0]],
    [
      { fileId: '1AbCdEfGhIjKlMnOpQrStUv', fileName: '0081234501.jpg' },
      { fileId: '1ZyXwVuTsRqPoNmLkJiHgFe', fileName: '9999999999.jpg' },
    ],
    true,
  );
  assert.equal(result.matchedCount, 1);
  assert.equal(result.updatedStudents[0].photoUrl, '/api/public/drive-photo/1AbCdEfGhIjKlMnOpQrStUv');
  assert.deepEqual(result.unmatchedFiles, ['9999999999.jpg']);
});

test('normalizeSklConfig clamps font sizes, limits header lines to 6, and preserves defaults', () => {
  const def = getDefaultSklConfig(baseSchool);
  assert.equal(def.headerLines.length, 3);
  assert.equal(def.headerAlign, 'center');

  const custom = normalizeSklConfig(
    {
      headerAlign: 'left',
      logoPosition: 'right',
      bodyFontSize: 40,
      headerLines: Array.from({ length: 9 }, (_, i) => ({
        id: `l-${i}`,
        text: `Baris ${i + 1}`,
        fontSize: i === 0 ? 99 : 14,
        bold: true,
      })),
    },
    baseSchool,
  );
  assert.equal(custom.headerLines.length, 6);
  assert.equal(custom.headerLines[0].fontSize, 32);
  assert.equal(custom.bodyFontSize, 18);
  assert.equal(custom.headerAlign, 'left');
  assert.equal(custom.logoPosition, 'right');
});

test('normalizeSklConfig defaults to dual logos and clamps font, margins, and lineHeight safely', () => {
  const def = getDefaultSklConfig(baseSchool);
  assert.equal(def.logoPosition, 'dual');
  assert.equal(def.showRegionalLogo, true);
  assert.equal(def.showSchoolLogo, true);
  assert.equal(def.fontFamily, 'newsreader');

  const clamped = normalizeSklConfig(
    {
      fontFamily: 'times',
      marginTopMm: 2,
      marginBottomMm: 99,
      marginLeftMm: 5,
      marginRightMm: 60,
      lineHeight: 3.5,
      showRegionalLogo: false,
      showSchoolLogo: true,
    },
    baseSchool,
  );
  assert.equal(clamped.fontFamily, 'times');
  assert.equal(clamped.marginTopMm, 8);
  assert.equal(clamped.marginBottomMm, 45);
  assert.equal(clamped.marginLeftMm, 8);
  assert.equal(clamped.marginRightMm, 45);
  assert.equal(clamped.lineHeight, 1.5);
  assert.equal(clamped.showRegionalLogo, false);
  assert.equal(clamped.showSchoolLogo, true);

  const validLh = normalizeSklConfig({ lineHeight: 1.85 }, baseSchool);
  assert.equal(validLh.lineHeight, 1.85);
});

test('getCurrentSchoolLocalIso makes immediate unlock open across WIB, WITA, and WIT', () => {
  const nowMs = Date.parse('2026-05-01T08:15:30Z');
  for (const tz of ['WIB', 'WITA', 'WIT'] as const) {
    const localIso = getCurrentSchoolLocalIso(tz, nowMs);
    const unlockedSchool: SchoolPublic = {
      ...baseSchool,
      timezone: tz,
      isReleaseLocked: false,
      releaseAt: localIso,
    };
    const state = getReleaseState(unlockedSchool, nowMs + 1000);
    assert.equal(state.canAccess, true, `Expected immediate unlock to open for ${tz}`);
    assert.equal(state.reason, 'open');
  }
});

test('matchDriveSklsToStudents maps Drive SKL PDFs accurately by NISN', () => {
  const result = matchDriveSklsToStudents(
    [sampleStudents[0]],
    [
      { fileId: '1PdfSklFileId1234567890', fileName: 'SKL_0081234501_Alya.pdf' },
      { fileId: '1OtherPdfFileId98765432', fileName: '9999999999.pdf' },
    ],
    true,
  );
  assert.equal(result.matchedCount, 1);
  assert.equal(result.updatedStudents[0].sklDriveFileId, '1PdfSklFileId1234567890');
  assert.equal(result.updatedStudents[0].sklDriveUrl, '/api/public/drive-skl/1PdfSklFileId1234567890');
  assert.deepEqual(result.unmatchedFiles, ['9999999999.pdf']);
});

test('extractGoogleSpreadsheetId and validateSafeDocumentUrl validate safe URLs and block unsafe schemes', () => {
  assert.equal(
    extractGoogleSpreadsheetId('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
  );
  assert.equal(extractGoogleSpreadsheetId('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'), '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
  assert.equal(extractGoogleSpreadsheetId('https://evil.example.com/spreadsheets/d/abc1234567890'), null);

  assert.equal(validateSafeDocumentUrl('/api/public/drive-skl/1PdfSklFileId1234567890'), true);
  assert.equal(validateSafeDocumentUrl('https://drive.google.com/file/d/1PdfSklFileId1234567890/view'), true);
  assert.equal(validateSafeDocumentUrl('javascript:alert(1)'), false);
  assert.equal(validateSafeDocumentUrl('data:text/html;base64,PHNjcmlwdD4='), false);
});



