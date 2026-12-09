import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type {
  Jenjang,
  LoginMethod,
  PlatformGlobalConfig,
  SchoolAdminPrivate,
  SchoolPublic,
  SchoolStatus,
  SchoolWithAdmin,
  SklMode,
  StudentRecord,
  SyncAuditLog,
  TimezoneCode,
} from './src/types/portal';
import {
  computeSchoolStats,
  extractGoogleDriveFolderId,
  getCurrentSchoolLocalIso,
  matchDrivePhotosToStudents,
  matchDriveSklsToStudents,
  normalizeGraduationStatus,
  normalizeSklConfig,
  parseReleaseDateMs,
  parseStudentRowsFromRawObjects,
  slugifySchoolName,
  validateAppsScriptUrl,
  validateSafeDocumentUrl,
  validateSafeImageUrl,
  verifyStudentCredentials,
  type DrivePhotoEntry,
} from './src/utils/portalLogic';

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const STORE_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(STORE_DIR, 'portal-store.json');

// --- Secure Password Hashing (scrypt + random salt) ---
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derivedBuf.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, keyBuf);
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

// --- HMAC Signed In-Memory Session Tokens (never stored in localStorage) ---
interface SessionPayload {
  role: 'super_admin' | 'school_admin';
  schoolId?: string;
  email?: string;
  exp: number;
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 8 * 60 * 60 * 1000, // 8 hours
  };
  const body = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (!timingSafeCompareStrings(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

// --- Deterministic Seed Data & Auto-Persisted Operational Store ---
interface StoredSchoolRecord {
  publicData: SchoolPublic;
  privateAdmin: SchoolAdminPrivate;
  passwordHash: string | null;
}

interface PersistedPortalSnapshot {
  version: number;
  superAdminClaimedHash: string | null;
  schools: [string, StoredSchoolRecord][];
  studentsBySchool: [string, StudentRecord[]][];
  syncLogs: SyncAuditLog[];
  globalConfig: PlatformGlobalConfig;
}

let superAdminClaimedHash: string | null = null;

function createFutureLocalIso(daysAhead: number, hour: number): string {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:00:00`;
}

function createPastLocalIso(daysAgo: number, hour: number): string {
  const dt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:00:00`;
}

const nowIsoInit = new Date().toISOString();

// Default data dikosongkan sesuai kebutuhan produksi — seluruh data sekolah & siswa diisi mandiri
const schoolsMap = new Map<string, StoredSchoolRecord>();
const studentsBySchool = new Map<string, StudentRecord[]>();
let syncLogs: SyncAuditLog[] = [];

let globalConfig: PlatformGlobalConfig = {
  defaultAppsScriptUrl: '',
  templateSpreadsheetUrl: 'https://docs.google.com/spreadsheets/',
  announcementYear: '2025/2026',
  maintenanceMode: false,
  updatedAt: nowIsoInit,
};

// --- Automatic Durable Disk Persistence (Zero Manual Sync Required) ---
function persistStore(): void {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    const snapshot: PersistedPortalSnapshot = {
      version: 3,
      superAdminClaimedHash,
      schools: Array.from(schoolsMap.entries()),
      studentsBySchool: Array.from(studentsBySchool.entries()),
      syncLogs: syncLogs.slice(0, 120),
      globalConfig,
    };
    const tmpPath = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_FILE);
  } catch (err) {
    console.error('Auto-persist store failed:', err);
  }
}

function hydrateStoreFromDisk(): void {
  if (!fs.existsSync(STORE_FILE)) {
    persistStore();
    return;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedPortalSnapshot>;
    if (typeof parsed.superAdminClaimedHash === 'string' || parsed.superAdminClaimedHash === null) {
      superAdminClaimedHash = parsed.superAdminClaimedHash;
    }
    if (Array.isArray(parsed.schools)) {
      schoolsMap.clear();
      for (const [id, rec] of parsed.schools) {
        if (rec?.publicData && rec?.privateAdmin) {
          if (rec.publicData.principalSignatureUrl === undefined) {
            rec.publicData.principalSignatureUrl = '';
          }
          if (rec.publicData.schoolStampUrl === undefined) {
            rec.publicData.schoolStampUrl = '';
          }
          if (rec.publicData.regionalLogoUrl === undefined) {
            rec.publicData.regionalLogoUrl = '';
          }
          if (!rec.publicData.sklMode) {
            rec.publicData.sklMode = 'auto';
          }
          if (rec.publicData.sklDriveFolderUrl === undefined) {
            rec.publicData.sklDriveFolderUrl = '';
          }
          schoolsMap.set(id, rec);
        }
      }
    }
    if (Array.isArray(parsed.studentsBySchool)) {
      studentsBySchool.clear();
      for (const [id, list] of parsed.studentsBySchool) {
        if (Array.isArray(list)) {
          studentsBySchool.set(id, list);
        }
      }
    }
    if (Array.isArray(parsed.syncLogs)) {
      syncLogs = parsed.syncLogs;
    }
    if (parsed.globalConfig) {
      globalConfig = { ...globalConfig, ...parsed.globalConfig };
    }
  } catch (err) {
    console.warn('Could not hydrate persisted store, starting empty:', err);
  }
}

hydrateStoreFromDisk();

// --- Automatic Background Synchronization Engine (Operational Store + Apps Script) ---
function recordAutoSyncMutation(schoolId: string, summaryMessage: string): void {
  const rec = schoolsMap.get(schoolId);
  if (!rec) return;
  const nowIso = new Date().toISOString();
  const currentStudents = studentsBySchool.get(schoolId) || [];
  rec.publicData.syncStatus = 'Synced';
  rec.publicData.lastSyncAt = nowIso;
  rec.publicData.updatedAt = nowIso;

  syncLogs.unshift({
    logId: `log-auto-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    schoolId,
    schoolName: rec.publicData.name,
    actorUid: rec.publicData.ownerUid,
    direction: 'auto_sync',
    recordCount: currentStudents.length,
    status: 'success',
    message: summaryMessage,
    createdAt: nowIso,
  });
  if (syncLogs.length > 120) syncLogs.length = 120;
  persistStore();

  // If Apps Script URL is configured (school-level or global default), push automatically in background
  const targetUrl = (rec.privateAdmin.appsScriptUrl || globalConfig.defaultAppsScriptUrl || '').trim();
  if (!targetUrl || !validateAppsScriptUrl(targetUrl).valid) {
    return;
  }

  void (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushStudents',
          school_id: schoolId,
          students: currentStudents,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!data.ok) throw new Error(data.error || 'Apps Script menolak sinkronisasi otomatis.');
      const syncedAt = new Date().toISOString();
      rec.publicData.syncStatus = 'Synced';
      rec.publicData.lastSyncAt = syncedAt;
      syncLogs.unshift({
        logId: `log-gas-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'push_to_sheet',
        recordCount: currentStudents.length,
        status: 'success',
        message: `Sinkronisasi otomatis ke Google Spreadsheet berhasil (${currentStudents.length} siswa).`,
        createdAt: syncedAt,
      });
      persistStore();
    } catch (err) {
      const errAt = new Date().toISOString();
      syncLogs.unshift({
        logId: `log-gas-err-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'push_to_sheet',
        recordCount: 0,
        status: 'error',
        message: `Auto-sync Spreadsheet tertunda: ${err instanceof Error ? err.message : String(err)}`,
        createdAt: errAt,
      });
      persistStore();
    } finally {
      clearTimeout(timeout);
    }
  })();
}

// --- Express App & Security Middleware ---
const app = express();
app.use(express.json({ limit: '5mb' }));

interface AuthenticatedRequest extends Request {
  session?: SessionPayload;
}

function requireRole(role: 'super_admin' | 'school_admin') {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, error: 'Autentikasi diperlukan.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload || payload.role !== role) {
      res.status(403).json({ ok: false, error: 'Akses ditolak untuk peran Anda.' });
      return;
    }
    if (role === 'school_admin' && (!payload.schoolId || !schoolsMap.has(payload.schoolId))) {
      res.status(403).json({ ok: false, error: 'Sesi sekolah tidak valid.' });
      return;
    }
    req.session = payload;
    next();
  };
}

function serializeSchoolWithAdmin(record: StoredSchoolRecord): SchoolWithAdmin {
  const students = studentsBySchool.get(record.publicData.schoolId) || [];
  return {
    ...record.publicData,
    admin: {
      ...record.privateAdmin,
      hasPassword: Boolean(record.passwordHash),
    },
    stats: computeSchoolStats(students),
  };
}

// ============================================================================
// 1. PUBLIC ENDPOINTS (Per-School Student Portal & Self-Service Onboarding)
// ============================================================================

app.get('/api/public/schools', (req: Request, res: Response) => {
  const slugQuery = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
  if (slugQuery) {
    for (const rec of schoolsMap.values()) {
      if (rec.publicData.slug.toLowerCase() === slugQuery) {
        res.json({ ok: true, school: rec.publicData });
        return;
      }
    }
    res.status(404).json({ ok: false, error: 'Sekolah tidak ditemukan.' });
    return;
  }

  const approved: SchoolPublic[] = [];
  for (const rec of schoolsMap.values()) {
    if (rec.publicData.status === 'Approved') {
      approved.push(rec.publicData);
    }
  }
  res.json({
    ok: true,
    announcementYear: globalConfig.announcementYear,
    schools: approved,
  });
});

app.get('/api/sync', (req: Request, res: Response) => {
  const sinceRaw = typeof req.query.since === 'string' ? req.query.since.trim() : '';
  const slugQuery = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : NaN;
  const hasValidSince = !Number.isNaN(sinceMs);

  const schools: SchoolPublic[] = [];
  for (const rec of schoolsMap.values()) {
    if (slugQuery) {
      if (rec.publicData.slug.toLowerCase() !== slugQuery) continue;
    } else if (rec.publicData.status !== 'Approved') {
      continue;
    }
    if (hasValidSince) {
      const updatedMs = Date.parse(rec.publicData.updatedAt || '');
      if (!Number.isNaN(updatedMs) && updatedMs <= sinceMs) continue;
    }
    schools.push(rec.publicData);
  }

  res.json({
    ok: true,
    serverTime: new Date().toISOString(),
    since: hasValidSince ? sinceRaw : null,
    schools,
    globalConfig: {
      appLogoUrl: globalConfig.appLogoUrl || '',
      announcementYear: globalConfig.announcementYear,
      maintenanceMode: globalConfig.maintenanceMode,
      themeId: globalConfig.themeId || 'executive-navy',
      fontId: globalConfig.fontId || 'editorial',
      animationId: globalConfig.animationId || 'aurora-mesh',
      updatedAt: globalConfig.updatedAt,
    },
  });
});

app.post('/api/public/verify-student', (req: Request, res: Response) => {
  const schoolId = typeof req.body?.schoolId === 'string' ? req.body.schoolId.trim() : '';
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const birthDate = typeof req.body?.birthDate === 'string' ? req.body.birthDate.trim() : '';
  const examToken = typeof req.body?.examToken === 'string' ? req.body.examToken.trim() : '';

  const schoolRec = schoolsMap.get(schoolId);
  if (!schoolRec) {
    res.status(404).json({ ok: false, reason: 'not_found', message: 'Sekolah tidak ditemukan.' });
    return;
  }

  const school = schoolRec.publicData;
  const scopedStudents = studentsBySchool.get(school.schoolId) || [];
  const verification = verifyStudentCredentials(school, scopedStudents, {
    identifier,
    birthDate,
    examToken,
  });

  if (!verification.ok) {
    const messages: Record<string, string> = {
      pending: 'Sekolah ini masih menunggu verifikasi Super Admin dan belum membuka pengumuman.',
      suspended: 'Portal pengumuman sekolah ini sedang ditangguhkan sementara.',
      locked: 'Pengumuman kelulusan masih dikunci oleh Admin Sekolah.',
      countdown: 'Pengumuman kelulusan belum dibuka. Mohon tunggu hingga hitung mundur selesai.',
      invalid_credentials:
        'Data tidak cocok. Periksa kembali NISN/NIS serta Tanggal Lahir atau Token Ujian Anda.',
    };
    res.status(verification.reason === 'invalid_credentials' ? 401 : 403).json({
      ok: false,
      reason: verification.reason,
      message: messages[verification.reason] || 'Verifikasi gagal.',
      releaseState: verification.releaseState,
      school,
    });
    return;
  }

  res.json({
    ok: true,
    reason: 'open',
    releaseState: verification.releaseState,
    school,
    student: verification.student,
  });
});

app.post('/api/public/register-school', (req: Request, res: Response) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const jenjang = String(b.jenjang || '').trim() as Jenjang;
  const npsn = String(b.npsn || '').trim();
  const address = String(b.address || '').trim();
  const city = String(b.city || '').trim();
  const province = String(b.province || '').trim();
  const principalName = String(b.principalName || '').trim();
  const principalNip = String(b.principalNip || '').trim();
  const adminName = String(b.adminName || '').trim();
  const adminEmail = String(b.adminEmail || '').trim().toLowerCase();
  const adminWhatsapp = String(b.adminWhatsapp || '').trim();
  const adminPassword = String(b.adminPassword || '');
  const logoUrl = String(b.logoUrl || '').trim();
  const regionalLogoUrl = String(b.regionalLogoUrl || '').trim();
  const timezone = (String(b.timezone || 'WIB').trim() || 'WIB') as TimezoneCode;
  const releaseAt = String(b.releaseAt || createFutureLocalIso(7, 10)).trim();
  const spreadsheetId = String(b.spreadsheetId || '').trim();
  const appsScriptUrl = String(b.appsScriptUrl || '').trim();

  if (name.length < 3 || name.length > 140) {
    res.status(400).json({ ok: false, error: 'Nama resmi sekolah harus 3–140 karakter.' });
    return;
  }
  if (!['SD/MI', 'SMP/MTs', 'SMA/MA', 'SMK/MAK'].includes(jenjang)) {
    res.status(400).json({ ok: false, error: 'Jenjang sekolah tidak valid.' });
    return;
  }
  if (!/^[0-9]{8,12}$/.test(npsn)) {
    res.status(400).json({ ok: false, error: 'NPSN harus berupa 8–12 digit angka.' });
    return;
  }
  if (city.length < 2 || province.length < 2) {
    res.status(400).json({ ok: false, error: 'Kabupaten/Kota dan Provinsi wajib diisi.' });
    return;
  }
  if (adminName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    res.status(400).json({ ok: false, error: 'Nama dan Email resmi Admin Sekolah wajib valid.' });
    return;
  }
  if (adminPassword.length < 8) {
    res.status(400).json({ ok: false, error: 'Kata sandi Admin Sekolah minimal 8 karakter.' });
    return;
  }
  if (!['WIB', 'WITA', 'WIT'].includes(timezone)) {
    res.status(400).json({ ok: false, error: 'Zona waktu harus WIB, WITA, atau WIT.' });
    return;
  }
  if (logoUrl && !validateSafeImageUrl(logoUrl)) {
    res.status(400).json({ ok: false, error: 'Logo sekolah harus berupa berkas gambar PNG/JPG/WebP atau URL HTTPS valid.' });
    return;
  }
  if (regionalLogoUrl && !validateSafeImageUrl(regionalLogoUrl)) {
    res.status(400).json({ ok: false, error: 'Logo Provinsi/Kabupaten harus berupa berkas gambar PNG/JPG/WebP atau URL HTTPS valid.' });
    return;
  }
  if (appsScriptUrl) {
    const check = validateAppsScriptUrl(appsScriptUrl);
    if (!check.valid) {
      res.status(400).json({ ok: false, error: check.reason });
      return;
    }
  }

  for (const existing of schoolsMap.values()) {
    if (existing.publicData.npsn === npsn) {
      res.status(409).json({ ok: false, error: `Sekolah dengan NPSN ${npsn} sudah terdaftar.` });
      return;
    }
    if (existing.privateAdmin.adminEmail.toLowerCase() === adminEmail) {
      res.status(409).json({ ok: false, error: `Email admin ${adminEmail} sudah digunakan.` });
      return;
    }
  }

  const baseSlug = slugifySchoolName(name) || `sekolah-${npsn}`;
  let slug = baseSlug;
  let suffix = 1;
  while (Array.from(schoolsMap.values()).some((s) => s.publicData.slug === slug)) {
    slug = `${baseSlug}-${suffix++}`;
  }

  const schoolId = `sch-${npsn}-${crypto.randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();

  const publicData: SchoolPublic = {
    schoolId,
    slug,
    name,
    jenjang,
    npsn,
    address,
    city,
    province,
    principalName: principalName || 'Kepala Sekolah',
    principalNip,
    principalSignatureUrl: '',
    schoolStampUrl: '',
    logoUrl: logoUrl.slice(0, 260_000),
    regionalLogoUrl: regionalLogoUrl.slice(0, 260_000),
    status: 'Pending',
    timezone,
    releaseAt,
    isReleaseLocked: true,
    loginMethod: 'dob',
    letterHeaderTitle: `DINAS PENDIDIKAN ${province.toUpperCase()}`,
    letterHeaderSubtitle: `${address ? `${address}, ` : ''}${city}, ${province} · NPSN ${npsn}`,
    letterNumberPrefix: `421/SKL-${new Date().getFullYear()}`,
    letterCity: city,
    signerTitle: 'Kepala Sekolah',
    passMessage:
      'Selamat atas kelulusan Anda. Surat Keterangan Kelulusan ini dapat dicetak sebagai bukti resmi sementara.',
    failMessage: 'Harap menghubungi pihak sekolah / bagian kurikulum untuk tindak lanjut.',
    pendingMessage: 'Data kelulusan Anda sedang dalam proses verifikasi oleh panitia sekolah.',
    sklMode: 'auto',
    sklDriveFolderUrl: '',
    syncStatus: 'Synced',
    lastSyncAt: nowIso,
    ownerUid: `owner-${schoolId}`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const privateAdmin: SchoolAdminPrivate = {
    schoolId,
    ownerUid: publicData.ownerUid,
    adminName,
    adminEmail,
    adminWhatsapp,
    spreadsheetId,
    appsScriptUrl,
    updatedAt: nowIso,
  };

  schoolsMap.set(schoolId, {
    publicData,
    privateAdmin,
    passwordHash: hashPassword(adminPassword),
  });
  studentsBySchool.set(schoolId, []);
  persistStore();

  res.status(201).json({
    ok: true,
    school: publicData,
    message:
      'Pendaftaran sekolah berhasil dikirim dengan status Menunggu Verifikasi (Pending). Anda dapat masuk ke Panel Admin Sekolah setelah Super Admin menyetujui pendaftaran ini.',
  });
});

// ============================================================================
// 2. AUTHENTICATION ENDPOINTS (School Admin & Super Admin)
// ============================================================================

app.post('/api/auth/school-admin/login', (req: Request, res: Response) => {
  const emailOrNpsn = String(req.body?.emailOrNpsn || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!emailOrNpsn || !password) {
    res.status(400).json({ ok: false, error: 'Email/NPSN dan kata sandi wajib diisi.' });
    return;
  }

  let matched: StoredSchoolRecord | undefined;
  for (const rec of schoolsMap.values()) {
    if (
      rec.privateAdmin.adminEmail.toLowerCase() === emailOrNpsn ||
      rec.publicData.npsn.toLowerCase() === emailOrNpsn
    ) {
      matched = rec;
      break;
    }
  }

  if (!matched || !matched.passwordHash || !verifyPassword(password, matched.passwordHash)) {
    res.status(401).json({
      ok: false,
      error: 'Kredensial Admin Sekolah tidak valid atau kata sandi belum diaktifkan oleh Super Admin.',
    });
    return;
  }

  if (matched.publicData.status === 'Pending') {
    res.status(403).json({
      ok: false,
      error: 'Pendaftaran sekolah Anda masih berstatus Menunggu Verifikasi (Pending) oleh Super Admin.',
    });
    return;
  }

  if (matched.publicData.status === 'Suspended') {
    res.status(403).json({
      ok: false,
      error: 'Akses sekolah Anda sedang Ditangguhkan (Suspended) oleh Super Admin.',
    });
    return;
  }

  const token = signSessionToken({
    role: 'school_admin',
    schoolId: matched.publicData.schoolId,
    email: matched.privateAdmin.adminEmail,
  });

  res.json({
    ok: true,
    token,
    school: serializeSchoolWithAdmin(matched),
  });
});

// --- Sliding-Window Rate Limiter for Sensitive Auth Routes ---
const authRateWindows = new Map<string, number[]>();
function isRateLimited(bucketKey: string, maxAttempts: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = (authRateWindows.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxAttempts) {
    authRateWindows.set(bucketKey, prev);
    return true;
  }
  prev.push(now);
  authRateWindows.set(bucketKey, prev);
  return false;
}

app.get('/api/public/config', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    appLogoUrl: globalConfig.appLogoUrl || '',
    announcementYear: globalConfig.announcementYear,
    maintenanceMode: globalConfig.maintenanceMode,
    themeId: globalConfig.themeId || 'executive-navy',
    fontId: globalConfig.fontId || 'editorial',
    animationId: globalConfig.animationId || 'aurora-mesh',
    updatedAt: globalConfig.updatedAt,
  });
});

app.put('/api/appearance', (req: AuthenticatedRequest, res: Response) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ ok: false, error: 'Sesi admin diperlukan untuk menyimpan tampilan.' });
    return;
  }
  const session = verifySessionToken(authHeader.slice(7).trim());
  if (!session || (session.role !== 'super_admin' && session.role !== 'school_admin')) {
    res.status(403).json({ ok: false, error: 'Akses tidak valid untuk mengubah tampilan.' });
    return;
  }
  const b = req.body || {};
  globalConfig = {
    ...globalConfig,
    themeId: typeof b.themeId === 'string' && b.themeId.trim() ? b.themeId.trim() : globalConfig.themeId || 'executive-navy',
    fontId: typeof b.fontId === 'string' && b.fontId.trim() ? b.fontId.trim() : globalConfig.fontId || 'editorial',
    animationId: typeof b.animationId === 'string' && b.animationId.trim() ? b.animationId.trim() : globalConfig.animationId || 'aurora-mesh',
    updatedAt: new Date().toISOString(),
  };
  persistStore();
  res.json({ ok: true, globalConfig });
});

app.get('/api/public/drive-photo/:fileId', async (req: Request, res: Response) => {
  const fileId = String(req.params.fileId || '').trim();
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
    res.status(400).send('Invalid file ID');
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const driveUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w800`;
    const upstream = await fetch(driveUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'PortalKelulusan/1.0' },
    });
    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !contentType.toLowerCase().startsWith('image/')) {
      res.status(404).send('Image not found or folder is not public');
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch {
    res.status(502).send('Failed to fetch Google Drive photo');
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/public/drive-skl/:fileId', async (req: Request, res: Response) => {
  const fileId = String(req.params.fileId || '').trim();
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
    res.status(400).send('Invalid file ID');
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const driveUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
    const upstream = await fetch(driveUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'PortalKelulusan/1.0' },
    });
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!upstream.ok || contentType.includes('text/html')) {
      res.status(404).send('Berkas SKL PDF tidak dapat diunduh. Pastikan izin file di Google Drive diatur "Siapa saja yang memiliki link".');
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType.includes('pdf') ? 'application/pdf' : contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="SKL-${fileId}.pdf"`);
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(buf);
  } catch {
    res.status(502).send('Gagal mengunduh berkas SKL dari Google Drive.');
  } finally {
    clearTimeout(timeout);
  }
});

app.post('/api/auth/school-admin/reset-password', (req: Request, res: Response) => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  if (isRateLimited(`reset-school:${ip}`, 10, 10 * 60 * 1000)) {
    res.status(429).json({
      ok: false,
      error: 'Terlalu banyak percobaan reset kata sandi. Silakan coba lagi dalam beberapa menit.',
    });
    return;
  }

  const email = String(req.body?.email || '').trim().toLowerCase();
  const npsn = String(req.body?.npsn || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9]{8,12}$/.test(npsn)) {
    res.status(400).json({ ok: false, error: 'Masukkan Email resmi sekolah dan NPSN (8–12 digit) yang valid.' });
    return;
  }
  if (newPassword.length < 8) {
    res.status(400).json({ ok: false, error: 'Kata sandi baru minimal 8 karakter.' });
    return;
  }

  let matched: StoredSchoolRecord | undefined;
  for (const rec of schoolsMap.values()) {
    if (
      rec.privateAdmin.adminEmail.toLowerCase() === email &&
      rec.publicData.npsn.trim() === npsn
    ) {
      matched = rec;
      break;
    }
  }

  if (!matched) {
    res.status(401).json({
      ok: false,
      error: 'Kombinasi Email dan NPSN tidak cocok dengan data sekolah terdaftar.',
    });
    return;
  }

  matched.passwordHash = hashPassword(newPassword);
  matched.privateAdmin.updatedAt = new Date().toISOString();
  persistStore();
  res.json({
    ok: true,
    message: `Kata sandi Admin Sekolah untuk ${matched.publicData.name} berhasil diperbarui. Silakan masuk dengan kata sandi baru.`,
  });
});

app.get('/api/auth/super-admin/status', (_req: Request, res: Response) => {
  const envConfigured = Boolean(process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim());
  const requiresInitialClaim = !envConfigured && !superAdminClaimedHash;
  res.json({
    ok: true,
    envConfigured,
    requiresInitialClaim,
  });
});

app.post('/api/auth/super-admin/claim', (req: Request, res: Response) => {
  const envConfigured = Boolean(process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim());
  if (envConfigured || superAdminClaimedHash) {
    res.status(409).json({
      ok: false,
      error: 'Kata sandi Super Admin sudah ditetapkan. Silakan masuk menggunakan kata sandi yang terdaftar.',
    });
    return;
  }

  const passcode = String(req.body?.passcode || '');
  if (passcode.length < 8) {
    res.status(400).json({ ok: false, error: 'Kata sandi Super Admin minimal 8 karakter.' });
    return;
  }

  superAdminClaimedHash = hashPassword(passcode);
  persistStore();
  const token = signSessionToken({ role: 'super_admin' });
  res.status(201).json({
    ok: true,
    token,
    message: 'Kata sandi Super Admin berhasil diaktifkan.',
  });
});

app.post('/api/auth/super-admin/login', (req: Request, res: Response) => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  if (isRateLimited(`super-login:${ip}`, 35, 60 * 1000)) {
    res.status(429).json({ ok: false, error: 'Terlalu banyak percobaan. Tunggu sebentar.' });
    return;
  }

  const passcode = String(req.body?.passcode || '');
  if (!passcode) {
    res.status(400).json({ ok: false, error: 'Kata sandi Super Admin wajib diisi.' });
    return;
  }

  const envPass = (process.env.SUPER_ADMIN_PASSCODE || '').trim();
  let isValid = false;
  if (envPass) {
    isValid = timingSafeCompareStrings(passcode, envPass);
  } else if (superAdminClaimedHash) {
    isValid = verifyPassword(passcode, superAdminClaimedHash);
  } else {
    res.status(403).json({
      ok: false,
      error: 'Akses Super Admin belum diaktivasi. Silakan selesaikan aktivasi pertama terlebih dahulu.',
    });
    return;
  }

  if (!isValid) {
    res.status(401).json({ ok: false, error: 'Kata sandi Super Admin tidak valid.' });
    return;
  }

  const token = signSessionToken({ role: 'super_admin' });
  res.json({ ok: true, token });
});

// ============================================================================
// 3. SCHOOL ADMIN ENDPOINTS (Strictly Scoped to session.schoolId + Auto-Sync)
// ============================================================================

app.get('/api/school-admin/dashboard', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const students = studentsBySchool.get(schoolId) || [];
  const logs = syncLogs.filter((l) => l.schoolId === schoolId).slice(0, 30);

  res.json({
    ok: true,
    school: serializeSchoolWithAdmin(rec),
    students,
    stats: computeSchoolStats(students),
    syncLogs: logs,
  });
});

app.post('/api/school-admin/students', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const b = req.body || {};
  const nisn = String(b.nisn || '').trim();
  const name = String(b.name || '').trim();
  const className = String(b.className || '').trim();
  const birthDate = String(b.birthDate || '').trim();

  if (!/^[a-zA-Z0-9-]{4,20}$/.test(nisn)) {
    res.status(400).json({ ok: false, error: 'NISN harus 4–20 karakter alfanumerik.' });
    return;
  }
  if (name.length < 2 || !className || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    res.status(400).json({ ok: false, error: 'Nama, Kelas, dan Tanggal Lahir (YYYY-MM-DD) wajib diisi.' });
    return;
  }

  const students = studentsBySchool.get(schoolId) || [];
  if (students.some((s) => s.nisn.toLowerCase() === nisn.toLowerCase())) {
    res.status(409).json({ ok: false, error: `Siswa dengan NISN ${nisn} sudah terdaftar di sekolah ini.` });
    return;
  }

  let averageScore: number | null = null;
  if (b.averageScore !== '' && b.averageScore !== null && b.averageScore !== undefined) {
    const num = Number(b.averageScore);
    if (Number.isNaN(num) || num < 0 || num > 100) {
      res.status(400).json({ ok: false, error: 'Nilai rata-rata harus antara 0 hingga 100.' });
      return;
    }
    averageScore = Math.round(num * 100) / 100;
  }

  const photoUrl = String(b.photoUrl || '').trim();
  if (photoUrl && !validateSafeImageUrl(photoUrl)) {
    res.status(400).json({ ok: false, error: 'Foto siswa harus berupa gambar PNG/JPEG/WebP atau URL HTTPS yang valid.' });
    return;
  }
  const sklDriveUrl = String(b.sklDriveUrl || '').trim();
  if (sklDriveUrl && !validateSafeDocumentUrl(sklDriveUrl)) {
    res.status(400).json({ ok: false, error: 'Tautan SKL Google Drive harus berupa URL HTTPS yang valid.' });
    return;
  }
  const sklDriveFileId = String(b.sklDriveFileId || '').trim().slice(0, 120);

  const nowIso = new Date().toISOString();
  const created: StudentRecord = {
    schoolId,
    studentId: `st-${schoolId}-${crypto.randomBytes(4).toString('hex')}`,
    nisn,
    nis: String(b.nis || '').trim().slice(0, 24),
    name: name.slice(0, 140),
    className: className.slice(0, 40),
    major: String(b.major || '').trim().slice(0, 80),
    birthPlace: String(b.birthPlace || '').trim().slice(0, 80),
    birthDate,
    examToken: String(b.examToken || '').trim().slice(0, 40),
    status: normalizeGraduationStatus(b.status),
    averageScore,
    sklNumber: String(b.sklNumber || '').trim().slice(0, 80),
    notes: String(b.notes || '').trim().slice(0, 400),
    photoUrl: photoUrl.slice(0, 260_000),
    sklDriveFileId,
    sklDriveUrl: sklDriveUrl.slice(0, 500),
    updatedAt: nowIso,
  };

  students.push(created);
  studentsBySchool.set(schoolId, students);
  recordAutoSyncMutation(schoolId, `Auto-sync: Siswa baru ${created.name} (${created.nisn}) tersimpan.`);

  res.status(201).json({ ok: true, student: created, stats: computeSchoolStats(students) });
});

app.put('/api/school-admin/students/:studentId', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const studentId = req.params.studentId;
  const students = studentsBySchool.get(schoolId) || [];
  const idx = students.findIndex((s) => s.studentId === studentId && s.schoolId === schoolId);
  if (idx === -1) {
    res.status(404).json({ ok: false, error: 'Data siswa tidak ditemukan pada sekolah ini.' });
    return;
  }

  const b = req.body || {};
  const existing = students[idx];
  const nisn = String(b.nisn ?? existing.nisn).trim();
  const name = String(b.name ?? existing.name).trim();
  const className = String(b.className ?? existing.className).trim();
  const birthDate = String(b.birthDate ?? existing.birthDate).trim();

  if (!/^[a-zA-Z0-9-]{4,20}$/.test(nisn) || name.length < 2 || !className || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    res.status(400).json({ ok: false, error: 'Input siswa tidak valid.' });
    return;
  }

  let averageScore: number | null = existing.averageScore;
  if (b.averageScore === '' || b.averageScore === null) {
    averageScore = null;
  } else if (b.averageScore !== undefined) {
    const num = Number(b.averageScore);
    if (Number.isNaN(num) || num < 0 || num > 100) {
      res.status(400).json({ ok: false, error: 'Nilai rata-rata harus 0–100.' });
      return;
    }
    averageScore = Math.round(num * 100) / 100;
  }

  const nextPhotoUrl = b.photoUrl !== undefined ? String(b.photoUrl || '').trim() : existing.photoUrl || '';
  if (nextPhotoUrl && !validateSafeImageUrl(nextPhotoUrl)) {
    res.status(400).json({ ok: false, error: 'Foto siswa tidak valid.' });
    return;
  }
  const nextSklDriveUrl =
    b.sklDriveUrl !== undefined ? String(b.sklDriveUrl || '').trim() : existing.sklDriveUrl || '';
  if (nextSklDriveUrl && !validateSafeDocumentUrl(nextSklDriveUrl)) {
    res.status(400).json({ ok: false, error: 'Tautan SKL Google Drive tidak valid.' });
    return;
  }
  const nextSklDriveFileId =
    b.sklDriveFileId !== undefined ? String(b.sklDriveFileId || '').trim() : existing.sklDriveFileId || '';

  const updated: StudentRecord = {
    ...existing,
    schoolId,
    nisn,
    nis: String(b.nis ?? existing.nis).trim().slice(0, 24),
    name: name.slice(0, 140),
    className: className.slice(0, 40),
    major: String(b.major ?? existing.major).trim().slice(0, 80),
    birthPlace: String(b.birthPlace ?? existing.birthPlace).trim().slice(0, 80),
    birthDate,
    examToken: String(b.examToken ?? existing.examToken).trim().slice(0, 40),
    status: normalizeGraduationStatus(b.status ?? existing.status),
    averageScore,
    sklNumber: String(b.sklNumber ?? existing.sklNumber).trim().slice(0, 80),
    notes: String(b.notes ?? existing.notes).trim().slice(0, 400),
    photoUrl: nextPhotoUrl.slice(0, 260_000),
    sklDriveFileId: nextSklDriveFileId.slice(0, 120),
    sklDriveUrl: nextSklDriveUrl.slice(0, 500),
    updatedAt: new Date().toISOString(),
  };

  students[idx] = updated;
  recordAutoSyncMutation(schoolId, `Auto-sync: Data siswa ${updated.name} (${updated.nisn}) diperbarui.`);
  res.json({ ok: true, student: updated, stats: computeSchoolStats(students) });
});

app.delete('/api/school-admin/students/:studentId', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const studentId = req.params.studentId;
  const students = studentsBySchool.get(schoolId) || [];
  const target = students.find((s) => s.studentId === studentId && s.schoolId === schoolId);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Data siswa tidak ditemukan pada sekolah ini.' });
    return;
  }
  const next = students.filter((s) => !(s.studentId === studentId && s.schoolId === schoolId));
  studentsBySchool.set(schoolId, next);
  recordAutoSyncMutation(schoolId, `Auto-sync: Data siswa ${target.name} dihapus.`);
  res.json({ ok: true, stats: computeSchoolStats(next) });
});

app.post('/api/school-admin/students/import', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const rawRows = Array.isArray(req.body?.rows) ? (req.body.rows as Record<string, unknown>[]) : [];
  const replaceAll = Boolean(req.body?.replaceAll);

  if (rawRows.length === 0) {
    res.status(400).json({ ok: false, error: 'Tidak ada baris data siswa untuk diimpor.' });
    return;
  }

  const parsed = parseStudentRowsFromRawObjects(rawRows, schoolId);
  if (parsed.valid.length === 0) {
    res.status(400).json({
      ok: false,
      error: 'Seluruh baris gagal validasi.',
      errors: parsed.errors,
    });
    return;
  }

  const current = replaceAll ? [] : [...(studentsBySchool.get(schoolId) || [])];
  for (const incoming of parsed.valid) {
    const existingIdx = current.findIndex((s) => s.nisn.toLowerCase() === incoming.nisn.toLowerCase());
    if (existingIdx >= 0) {
      current[existingIdx] = { ...incoming, studentId: current[existingIdx].studentId };
    } else {
      current.push(incoming);
    }
  }
  studentsBySchool.set(schoolId, current);

  const nowIso = new Date().toISOString();
  rec.publicData.syncStatus = 'Synced';
  rec.publicData.lastSyncAt = nowIso;
  rec.publicData.updatedAt = nowIso;

  const logEntry: SyncAuditLog = {
    logId: `log-${Date.now()}`,
    schoolId,
    schoolName: rec.publicData.name,
    actorUid: rec.publicData.ownerUid,
    direction: 'import_file',
    recordCount: parsed.valid.length,
    status: 'success',
    message: `Impor massal & auto-sync berhasil: ${parsed.valid.length} siswa diproses${parsed.errors.length ? ` (${parsed.errors.length} baris dilewati)` : ''}.`,
    createdAt: nowIso,
  };
  syncLogs.unshift(logEntry);
  persistStore();

  // Trigger silent background Apps Script sync if URL configured
  recordAutoSyncMutation(schoolId, `Auto-sync pasca impor massal (${current.length} total siswa).`);

  res.json({
    ok: true,
    importedCount: parsed.valid.length,
    errors: parsed.errors,
    students: current,
    stats: computeSchoolStats(current),
    log: logEntry,
  });
});

app.put('/api/school-admin/settings', requireRole('school_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const b = req.body || {};

  if (b.logoUrl !== undefined && b.logoUrl !== '' && !validateSafeImageUrl(String(b.logoUrl))) {
    res.status(400).json({ ok: false, error: 'Logo sekolah harus berupa gambar PNG/JPEG/WebP atau URL HTTPS valid.' });
    return;
  }
  if (
    b.regionalLogoUrl !== undefined &&
    b.regionalLogoUrl !== '' &&
    !validateSafeImageUrl(String(b.regionalLogoUrl))
  ) {
    res.status(400).json({
      ok: false,
      error: 'Logo Provinsi/Kabupaten harus berupa gambar PNG/JPEG/WebP atau URL HTTPS valid.',
    });
    return;
  }
  if (
    b.principalSignatureUrl !== undefined &&
    b.principalSignatureUrl !== '' &&
    !validateSafeImageUrl(String(b.principalSignatureUrl))
  ) {
    res.status(400).json({
      ok: false,
      error: 'Tanda tangan digital harus berupa gambar PNG/JPEG/WebP atau URL HTTPS yang valid.',
    });
    return;
  }
  if (
    b.schoolStampUrl !== undefined &&
    b.schoolStampUrl !== '' &&
    !validateSafeImageUrl(String(b.schoolStampUrl))
  ) {
    res.status(400).json({
      ok: false,
      error: 'Cap sekolah harus berupa gambar PNG/JPEG/WebP atau URL HTTPS yang valid.',
    });
    return;
  }
  if (b.appsScriptUrl !== undefined && String(b.appsScriptUrl).trim() !== '') {
    const check = validateAppsScriptUrl(String(b.appsScriptUrl));
    if (!check.valid) {
      res.status(400).json({ ok: false, error: check.reason });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  const p = rec.publicData;

  if (typeof b.name === 'string' && b.name.trim().length >= 3) p.name = b.name.trim().slice(0, 140);
  if (typeof b.address === 'string') p.address = b.address.trim().slice(0, 240);
  if (typeof b.city === 'string' && b.city.trim().length >= 2) p.city = b.city.trim().slice(0, 100);
  if (typeof b.province === 'string' && b.province.trim().length >= 2) p.province = b.province.trim().slice(0, 100);
  if (typeof b.principalName === 'string') p.principalName = b.principalName.trim().slice(0, 120);
  if (typeof b.principalNip === 'string') p.principalNip = b.principalNip.trim().slice(0, 40);
  if (typeof b.principalSignatureUrl === 'string') {
    p.principalSignatureUrl = b.principalSignatureUrl.trim().slice(0, 260_000);
  }
  if (typeof b.schoolStampUrl === 'string') {
    p.schoolStampUrl = b.schoolStampUrl.trim().slice(0, 260_000);
  }
  if (typeof b.logoUrl === 'string') p.logoUrl = b.logoUrl.trim().slice(0, 260_000);
  if (typeof b.regionalLogoUrl === 'string') p.regionalLogoUrl = b.regionalLogoUrl.trim().slice(0, 260_000);
  if (['WIB', 'WITA', 'WIT'].includes(b.timezone)) p.timezone = b.timezone as TimezoneCode;
  if (typeof b.releaseAt === 'string' && b.releaseAt.trim().length >= 10) p.releaseAt = b.releaseAt.trim().slice(0, 40);
  if (typeof b.isReleaseLocked === 'boolean') p.isReleaseLocked = b.isReleaseLocked;
  if (b.unlockNow === true) {
    p.isReleaseLocked = false;
    const currentReleaseMs = parseReleaseDateMs(p.releaseAt, p.timezone);
    if (Number.isNaN(currentReleaseMs) || currentReleaseMs > Date.now()) {
      p.releaseAt = getCurrentSchoolLocalIso(p.timezone);
    }
  }
  if (['dob', 'token', 'both'].includes(b.loginMethod)) p.loginMethod = b.loginMethod as LoginMethod;
  if (typeof b.letterHeaderTitle === 'string') p.letterHeaderTitle = b.letterHeaderTitle.trim().slice(0, 180);
  if (typeof b.letterHeaderSubtitle === 'string') p.letterHeaderSubtitle = b.letterHeaderSubtitle.trim().slice(0, 240);
  if (typeof b.letterNumberPrefix === 'string') p.letterNumberPrefix = b.letterNumberPrefix.trim().slice(0, 80);
  if (typeof b.letterCity === 'string') p.letterCity = b.letterCity.trim().slice(0, 100);
  if (typeof b.signerTitle === 'string') p.signerTitle = b.signerTitle.trim().slice(0, 100);
  if (typeof b.passMessage === 'string') p.passMessage = b.passMessage.trim().slice(0, 500);
  if (typeof b.failMessage === 'string') p.failMessage = b.failMessage.trim().slice(0, 500);
  if (typeof b.pendingMessage === 'string') p.pendingMessage = b.pendingMessage.trim().slice(0, 500);
  if (typeof b.drivePhotoFolderUrl === 'string') p.drivePhotoFolderUrl = b.drivePhotoFolderUrl.trim().slice(0, 400);
  if (b.sklMode === 'auto' || b.sklMode === 'drive') p.sklMode = b.sklMode as SklMode;
  if (typeof b.sklDriveFolderUrl === 'string') p.sklDriveFolderUrl = b.sklDriveFolderUrl.trim().slice(0, 400);
  if (b.sklConfig && typeof b.sklConfig === 'object') {
    p.sklConfig = normalizeSklConfig(b.sklConfig, p);
  }
  p.updatedAt = nowIso;

  if (typeof b.spreadsheetId === 'string') rec.privateAdmin.spreadsheetId = b.spreadsheetId.trim().slice(0, 200);
  if (typeof b.appsScriptUrl === 'string') rec.privateAdmin.appsScriptUrl = b.appsScriptUrl.trim().slice(0, 400);
  rec.privateAdmin.updatedAt = nowIso;

  recordAutoSyncMutation(schoolId, 'Auto-sync: Pengaturan sekolah, kop surat, dan jadwal rilis diperbarui.');

  res.json({ ok: true, school: serializeSchoolWithAdmin(rec) });
});

function parseDriveEmbeddedFolderHtml(html: string): DrivePhotoEntry[] {
  const entries: DrivePhotoEntry[] = [];
  const seen = new Set<string>();
  // Match Google Drive embeddedfolderview rows linking to /file/d/<ID>/view with visible title
  const entryRegex = /href="https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{10,120})\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(html)) !== null) {
    const fileId = match[1];
    const rawInner = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!fileId || !rawInner || seen.has(fileId)) continue;
    seen.add(fileId);
    entries.push({ fileId, fileName: rawInner });
  }
  return entries;
}

app.post('/api/school-admin/students/sync-drive-photos', requireRole('school_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const folderUrl = String(req.body?.folderUrl || '').trim();
  const manualEntries = Array.isArray(req.body?.entries)
    ? (req.body.entries as { fileId?: unknown; fileName?: unknown }[])
        .map((e) => ({
          fileId: String(e?.fileId || '').trim(),
          fileName: String(e?.fileName || '').trim(),
        }))
        .filter((e) => /^[a-zA-Z0-9_-]{10,120}$/.test(e.fileId) && e.fileName.length > 0)
    : [];

  let driveEntries: DrivePhotoEntry[] = [...manualEntries];
  let fetchedFromFolder = false;

  if (folderUrl) {
    const folderId = extractGoogleDriveFolderId(folderUrl);
    if (!folderId) {
      res.status(400).json({
        ok: false,
        error: 'Tautan folder Google Drive tidak valid. Gunakan link folder resmi dari drive.google.com/drive/folders/...',
      });
      return;
    }
    rec.publicData.drivePhotoFolderUrl = folderUrl.slice(0, 400);

    if (driveEntries.length === 0) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
        const resp = await fetch(embedUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': 'PortalKelulusan/1.0' },
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} saat membaca folder Google Drive.`);
        }
        const html = await resp.text();
        driveEntries = parseDriveEmbeddedFolderHtml(html);
        fetchedFromFolder = true;
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: `Gagal membaca isi folder Google Drive. Pastikan akses folder diatur "Siapa saja yang memiliki link (Pelihat)". (${err instanceof Error ? err.message : 'Koneksi gagal'})`,
        });
        return;
      } finally {
        clearTimeout(timeout);
      }
    }
  } else if (driveEntries.length === 0) {
    res.status(400).json({
      ok: false,
      error: 'Masukkan tautan folder Google Drive terlebih dahulu.',
    });
    return;
  }

  const currentStudents = studentsBySchool.get(schoolId) || [];
  const { updatedStudents, matchedCount, unmatchedFiles } = matchDrivePhotosToStudents(
    currentStudents,
    driveEntries,
    true,
  );
  studentsBySchool.set(schoolId, updatedStudents);
  rec.publicData.updatedAt = new Date().toISOString();

  const logEntry: SyncAuditLog = {
    logId: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    schoolId,
    schoolName: rec.publicData.name,
    actorUid: rec.publicData.ownerUid,
    direction: 'auto_sync',
    recordCount: matchedCount,
    status: 'success',
    message: `Sinkronisasi Foto Drive (NISN): ${matchedCount} siswa cocok dari ${driveEntries.length} berkas.`,
    createdAt: new Date().toISOString(),
  };
  syncLogs.unshift(logEntry);
  persistStore();

  res.json({
    ok: true,
    fetchedFromFolder,
    totalDriveFiles: driveEntries.length,
    matchedCount,
    unmatchedFiles: unmatchedFiles.slice(0, 30),
    students: updatedStudents,
    stats: computeSchoolStats(updatedStudents),
    school: serializeSchoolWithAdmin(rec),
    log: logEntry,
    message:
      matchedCount > 0
        ? `Berhasil mencocokkan ${matchedCount} foto siswa berdasarkan NISN dari ${driveEntries.length} berkas Google Drive.`
        : driveEntries.length === 0
          ? 'Folder Google Drive terbaca kosong atau belum dibagikan secara publik ("Siapa saja yang memiliki link").'
          : `Ditemukan ${driveEntries.length} berkas di Drive, tetapi belum ada nama berkas yang cocok dengan NISN siswa terdaftar.`,
  });
});

app.post('/api/school-admin/students/sync-drive-skls', requireRole('school_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const folderUrl = String(req.body?.folderUrl || '').trim();
  const manualEntries = Array.isArray(req.body?.entries)
    ? (req.body.entries as { fileId?: unknown; fileName?: unknown }[])
        .map((e) => ({
          fileId: String(e?.fileId || '').trim(),
          fileName: String(e?.fileName || '').trim(),
        }))
        .filter((e) => /^[a-zA-Z0-9_-]{10,120}$/.test(e.fileId) && e.fileName.length > 0)
    : [];

  let driveEntries: DrivePhotoEntry[] = [...manualEntries];
  let fetchedFromFolder = false;

  if (folderUrl) {
    const folderId = extractGoogleDriveFolderId(folderUrl);
    if (!folderId) {
      res.status(400).json({
        ok: false,
        error: 'Tautan folder Google Drive SKL tidak valid. Gunakan link folder resmi dari drive.google.com/drive/folders/...',
      });
      return;
    }
    rec.publicData.sklDriveFolderUrl = folderUrl.slice(0, 400);

    if (driveEntries.length === 0) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
        const resp = await fetch(embedUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': 'PortalKelulusan/1.0' },
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} saat membaca folder Google Drive SKL.`);
        }
        const html = await resp.text();
        driveEntries = parseDriveEmbeddedFolderHtml(html);
        fetchedFromFolder = true;
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: `Gagal membaca isi folder SKL Google Drive. Pastikan akses folder diatur "Siapa saja yang memiliki link (Pelihat)" atau masuk dengan Google Workspace. (${err instanceof Error ? err.message : 'Koneksi gagal'})`,
        });
        return;
      } finally {
        clearTimeout(timeout);
      }
    }
  } else if (driveEntries.length === 0) {
    res.status(400).json({
      ok: false,
      error: 'Masukkan tautan folder Google Drive SKL terlebih dahulu.',
    });
    return;
  }

  const currentStudents = studentsBySchool.get(schoolId) || [];
  const { updatedStudents, matchedCount, unmatchedFiles } = matchDriveSklsToStudents(
    currentStudents,
    driveEntries,
    true,
  );
  studentsBySchool.set(schoolId, updatedStudents);
  rec.publicData.sklMode = 'drive';
  rec.publicData.updatedAt = new Date().toISOString();

  const logEntry: SyncAuditLog = {
    logId: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    schoolId,
    schoolName: rec.publicData.name,
    actorUid: rec.publicData.ownerUid,
    direction: 'auto_sync',
    recordCount: matchedCount,
    status: 'success',
    message: `Sinkronisasi SKL PDF Drive (NISN): ${matchedCount} siswa cocok dari ${driveEntries.length} berkas.`,
    createdAt: new Date().toISOString(),
  };
  syncLogs.unshift(logEntry);
  persistStore();

  res.json({
    ok: true,
    fetchedFromFolder,
    totalDriveFiles: driveEntries.length,
    matchedCount,
    unmatchedFiles: unmatchedFiles.slice(0, 30),
    students: updatedStudents,
    stats: computeSchoolStats(updatedStudents),
    school: serializeSchoolWithAdmin(rec),
    log: logEntry,
    message:
      matchedCount > 0
        ? `Berhasil mencocokkan ${matchedCount} berkas SKL PDF berdasarkan NISN dari ${driveEntries.length} berkas Google Drive.`
        : driveEntries.length === 0
          ? 'Folder SKL Google Drive terbaca kosong atau belum dibagikan secara publik.'
          : `Ditemukan ${driveEntries.length} berkas di Drive, tetapi belum ada nama berkas yang cocok dengan NISN siswa terdaftar.`,
  });
});

app.post('/api/school-admin/sync-apps-script', requireRole('school_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.session!.schoolId!;
  const rec = schoolsMap.get(schoolId)!;
  const direction = req.body?.direction === 'push_to_sheet' ? 'push_to_sheet' : 'pull_from_sheet';
  const apiToken = typeof req.body?.apiToken === 'string' ? req.body.apiToken.trim() : '';
  const targetUrl = (
    (typeof req.body?.appsScriptUrl === 'string' && req.body.appsScriptUrl.trim()) ||
    rec.privateAdmin.appsScriptUrl ||
    globalConfig.defaultAppsScriptUrl
  ).trim();

  const urlCheck = validateAppsScriptUrl(targetUrl);
  if (!urlCheck.valid) {
    res.status(400).json({ ok: false, error: urlCheck.reason });
    return;
  }

  const nowIso = new Date().toISOString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    if (direction === 'pull_from_sheet') {
      const pullUrl = new URL(targetUrl);
      pullUrl.searchParams.set('action', 'pullStudents');
      pullUrl.searchParams.set('school_id', schoolId);
      if (apiToken) pullUrl.searchParams.set('token', apiToken);

      const response = await fetch(pullUrl.toString(), {
        method: 'GET',
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} dari Google Apps Script`);
      }
      const data = (await response.json()) as { ok?: boolean; error?: string; students?: Record<string, unknown>[] };
      if (!data.ok || !Array.isArray(data.students)) {
        throw new Error(data.error || 'Respons Apps Script tidak memuat array students.');
      }

      const parsed = parseStudentRowsFromRawObjects(data.students, schoolId);
      studentsBySchool.set(schoolId, parsed.valid);
      rec.publicData.syncStatus = 'Synced';
      rec.publicData.lastSyncAt = nowIso;

      const logEntry: SyncAuditLog = {
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'pull_from_sheet',
        recordCount: parsed.valid.length,
        status: 'success',
        message: `Tarik data dari Google Spreadsheet berhasil (${parsed.valid.length} siswa).`,
        createdAt: nowIso,
      };
      syncLogs.unshift(logEntry);
      persistStore();
      res.json({
        ok: true,
        students: parsed.valid,
        stats: computeSchoolStats(parsed.valid),
        log: logEntry,
      });
    } else {
      const currentStudents = studentsBySchool.get(schoolId) || [];
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushStudents',
          token: apiToken || undefined,
          school_id: schoolId,
          students: currentStudents,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} dari Google Apps Script`);
      }
      const data = (await response.json()) as { ok?: boolean; error?: string; count?: number };
      if (!data.ok) {
        throw new Error(data.error || 'Apps Script menolak permintaan pushStudents.');
      }

      rec.publicData.syncStatus = 'Synced';
      rec.publicData.lastSyncAt = nowIso;
      const logEntry: SyncAuditLog = {
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'push_to_sheet',
        recordCount: currentStudents.length,
        status: 'success',
        message: `Backup ${currentStudents.length} data siswa ke Google Spreadsheet berhasil.`,
        createdAt: nowIso,
      };
      syncLogs.unshift(logEntry);
      persistStore();
      res.json({ ok: true, count: currentStudents.length, log: logEntry });
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    rec.publicData.syncStatus = 'Error';
    const logEntry: SyncAuditLog = {
      logId: `log-${Date.now()}`,
      schoolId,
      schoolName: rec.publicData.name,
      actorUid: rec.publicData.ownerUid,
      direction,
      recordCount: 0,
      status: 'error',
      message: `Gagal sinkronisasi Apps Script: ${errMsg}`,
      createdAt: nowIso,
    };
    syncLogs.unshift(logEntry);
    persistStore();
    res.status(502).json({ ok: false, error: logEntry.message, log: logEntry });
  } finally {
    clearTimeout(timeout);
  }
});

// ============================================================================
// 4. SUPER ADMIN ENDPOINTS (Platform Governance Across All Schools)
// ============================================================================

app.get('/api/super-admin/overview', requireRole('super_admin'), (_req: AuthenticatedRequest, res: Response) => {
  const schools = Array.from(schoolsMap.values()).map(serializeSchoolWithAdmin);
  let totalStudents = 0;
  let totalLulus = 0;
  let approvedSchools = 0;
  let pendingSchools = 0;
  let suspendedSchools = 0;

  for (const s of schools) {
    if (s.status === 'Approved') approvedSchools++;
    else if (s.status === 'Pending') pendingSchools++;
    else suspendedSchools++;
    totalStudents += s.stats?.total || 0;
    totalLulus += s.stats?.lulus || 0;
  }

  res.json({
    ok: true,
    summary: {
      totalSchools: schools.length,
      approvedSchools,
      pendingSchools,
      suspendedSchools,
      totalStudents,
      totalLulus,
    },
    schools,
    globalConfig,
    syncLogs: syncLogs.slice(0, 60),
  });
});

app.patch('/api/super-admin/schools/:schoolId/status', requireRole('super_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.params.schoolId;
  const rec = schoolsMap.get(schoolId);
  if (!rec) {
    res.status(404).json({ ok: false, error: 'Sekolah tidak ditemukan.' });
    return;
  }
  const status = String(req.body?.status || '') as SchoolStatus;
  if (!['Pending', 'Approved', 'Suspended'].includes(status)) {
    res.status(400).json({ ok: false, error: 'Status sekolah tidak valid.' });
    return;
  }

  rec.publicData.status = status;
  rec.publicData.updatedAt = new Date().toISOString();
  persistStore();
  res.json({ ok: true, school: serializeSchoolWithAdmin(rec) });
});

app.post('/api/super-admin/schools/:schoolId/set-password', requireRole('super_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.params.schoolId;
  const rec = schoolsMap.get(schoolId);
  if (!rec) {
    res.status(404).json({ ok: false, error: 'Sekolah tidak ditemukan.' });
    return;
  }
  const newPassword = String(req.body?.password || '');
  if (newPassword.length < 8) {
    res.status(400).json({ ok: false, error: 'Kata sandi baru minimal 8 karakter.' });
    return;
  }
  rec.passwordHash = hashPassword(newPassword);
  rec.privateAdmin.updatedAt = new Date().toISOString();
  persistStore();
  res.json({
    ok: true,
    message: `Kredensial Admin Sekolah untuk ${rec.publicData.name} telah diperbarui.`,
    school: serializeSchoolWithAdmin(rec),
  });
});

app.put('/api/super-admin/schools/:schoolId', requireRole('super_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.params.schoolId;
  const rec = schoolsMap.get(schoolId);
  if (!rec) {
    res.status(404).json({ ok: false, error: 'Sekolah tidak ditemukan.' });
    return;
  }

  const b = req.body || {};
  const name = String(b.name ?? rec.publicData.name).trim();
  const jenjang = String(b.jenjang ?? rec.publicData.jenjang).trim() as Jenjang;
  const npsn = String(b.npsn ?? rec.publicData.npsn).trim();
  const city = String(b.city ?? rec.publicData.city).trim();
  const province = String(b.province ?? rec.publicData.province).trim();
  const adminName = String(b.adminName ?? rec.privateAdmin.adminName).trim();
  const adminEmail = String(b.adminEmail ?? rec.privateAdmin.adminEmail).trim().toLowerCase();

  if (name.length < 3 || name.length > 140) {
    res.status(400).json({ ok: false, error: 'Nama sekolah harus 3–140 karakter.' });
    return;
  }
  if (!['SD/MI', 'SMP/MTs', 'SMA/MA', 'SMK/MAK'].includes(jenjang)) {
    res.status(400).json({ ok: false, error: 'Jenjang sekolah tidak valid.' });
    return;
  }
  if (!/^[0-9]{8,12}$/.test(npsn)) {
    res.status(400).json({ ok: false, error: 'NPSN harus 8–12 digit angka.' });
    return;
  }
  if (city.length < 2 || province.length < 2) {
    res.status(400).json({ ok: false, error: 'Kabupaten/Kota dan Provinsi wajib diisi.' });
    return;
  }
  if (adminName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    res.status(400).json({ ok: false, error: 'Nama dan Email Admin Sekolah wajib valid.' });
    return;
  }

  for (const [otherId, other] of schoolsMap.entries()) {
    if (otherId === schoolId) continue;
    if (other.publicData.npsn === npsn) {
      res.status(409).json({ ok: false, error: `NPSN ${npsn} sudah digunakan sekolah lain.` });
      return;
    }
    if (other.privateAdmin.adminEmail.toLowerCase() === adminEmail) {
      res.status(409).json({ ok: false, error: `Email ${adminEmail} sudah digunakan sekolah lain.` });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  rec.publicData.name = name;
  rec.publicData.jenjang = jenjang;
  rec.publicData.npsn = npsn;
  rec.publicData.address = String(b.address ?? rec.publicData.address).trim().slice(0, 240);
  rec.publicData.city = city;
  rec.publicData.province = province;
  rec.publicData.principalName = String(b.principalName ?? rec.publicData.principalName).trim().slice(0, 120);
  rec.publicData.principalNip = String(b.principalNip ?? rec.publicData.principalNip).trim().slice(0, 40);
  if (['Pending', 'Approved', 'Suspended'].includes(String(b.status))) {
    rec.publicData.status = b.status as SchoolStatus;
  }
  if (['WIB', 'WITA', 'WIT'].includes(String(b.timezone))) {
    rec.publicData.timezone = b.timezone as TimezoneCode;
  }
  rec.publicData.updatedAt = nowIso;

  rec.privateAdmin.adminName = adminName.slice(0, 120);
  rec.privateAdmin.adminEmail = adminEmail.slice(0, 160);
  rec.privateAdmin.adminWhatsapp = String(b.adminWhatsapp ?? rec.privateAdmin.adminWhatsapp).trim().slice(0, 30);
  rec.privateAdmin.updatedAt = nowIso;

  const nextPassword = typeof b.newPassword === 'string' && b.newPassword.length > 0
    ? b.newPassword
    : typeof b.adminPassword === 'string' && b.adminPassword.length > 0
      ? b.adminPassword
      : '';
  if (nextPassword.length > 0) {
    if (nextPassword.length < 8) {
      res.status(400).json({ ok: false, error: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }
    rec.passwordHash = hashPassword(nextPassword);
  }

  persistStore();
  res.json({
    ok: true,
    message: `Akun sekolah ${rec.publicData.name} berhasil diperbarui.`,
    school: serializeSchoolWithAdmin(rec),
  });
});

app.delete('/api/super-admin/schools/:schoolId', requireRole('super_admin'), (req: AuthenticatedRequest, res: Response) => {
  const schoolId = req.params.schoolId;
  const rec = schoolsMap.get(schoolId);
  if (!rec) {
    res.status(404).json({ ok: false, error: 'Sekolah tidak ditemukan.' });
    return;
  }
  const schoolName = rec.publicData.name;
  schoolsMap.delete(schoolId);
  studentsBySchool.delete(schoolId);
  syncLogs = syncLogs.filter((l) => l.schoolId !== schoolId);
  persistStore();
  res.json({
    ok: true,
    message: `Akun sekolah ${schoolName} beserta seluruh data siswanya telah dihapus.`,
  });
});

app.put('/api/super-admin/global-config', requireRole('super_admin'), (req: AuthenticatedRequest, res: Response) => {
  const b = req.body || {};
  const defaultAppsScriptUrl = String(b.defaultAppsScriptUrl ?? globalConfig.defaultAppsScriptUrl).trim();
  if (defaultAppsScriptUrl) {
    const check = validateAppsScriptUrl(defaultAppsScriptUrl);
    if (!check.valid) {
      res.status(400).json({ ok: false, error: check.reason });
      return;
    }
  }
  const appLogoUrl =
    b.appLogoUrl !== undefined
      ? String(b.appLogoUrl || '').trim()
      : globalConfig.appLogoUrl || '';
  if (appLogoUrl && !validateSafeImageUrl(appLogoUrl)) {
    res.status(400).json({ ok: false, error: 'Logo aplikasi harus berupa gambar PNG/JPEG/WebP atau URL HTTPS valid.' });
    return;
  }
  globalConfig = {
    ...globalConfig,
    defaultAppsScriptUrl: defaultAppsScriptUrl.slice(0, 400),
    templateSpreadsheetUrl: String(b.templateSpreadsheetUrl ?? globalConfig.templateSpreadsheetUrl)
      .trim()
      .slice(0, 400),
    announcementYear: String(b.announcementYear ?? globalConfig.announcementYear).trim().slice(0, 20) || '2025/2026',
    maintenanceMode: Boolean(b.maintenanceMode),
    appLogoUrl: appLogoUrl.slice(0, 260_000),
    themeId: typeof b.themeId === 'string' && b.themeId.trim() ? b.themeId.trim() : globalConfig.themeId || 'executive-navy',
    fontId: typeof b.fontId === 'string' && b.fontId.trim() ? b.fontId.trim() : globalConfig.fontId || 'editorial',
    animationId: typeof b.animationId === 'string' && b.animationId.trim() ? b.animationId.trim() : globalConfig.animationId || 'aurora-mesh',
    updatedAt: new Date().toISOString(),
  };
  persistStore();
  res.json({ ok: true, globalConfig });
});

app.post('/api/super-admin/test-apps-script', requireRole('super_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const targetUrl = String(req.body?.appsScriptUrl || globalConfig.defaultAppsScriptUrl || '').trim();
  const check = validateAppsScriptUrl(targetUrl);
  if (!check.valid) {
    res.status(400).json({ ok: false, error: check.reason });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const healthUrl = new URL(targetUrl);
    healthUrl.searchParams.set('action', 'health');
    const resp = await fetch(healthUrl.toString(), { method: 'GET', signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    res.json({ ok: true, remoteResponse: data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: `Koneksi Apps Script gagal: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    clearTimeout(timeout);
  }
});

// ============================================================================
// 5. VITE MIDDLEWARE (DEV) & STATIC SERVING (PROD)
// ============================================================================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Portal Pengumuman Kelulusan Multi-Sekolah listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
