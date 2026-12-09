/**
 * Netlify Functions Backend (Hybrid PostgreSQL / Cloud SQL + Firestore Signal Architecture)
 *
 * - Menggunakan connection pooling (`pg.Pool`) dengan Object Method & SSL `rejectUnauthorized: false`
 * - Membaca env vars Netlify: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 * - Inisialisasi otomatis tabel SQL (CREATE TABLE IF NOT EXISTS) dengan kolom `updated_at` secara lazy
 * - Mendukung CRUD penuh (SELECT, INSERT, UPDATE, DELETE) dan Delta Sync (`GET ?since=<ISO>`)
 * - Tidak pernah dipanggil langsung dari browser ke PostgreSQL — seluruh kueri terisolasi di server.
 */
import crypto from 'node:crypto';
import { Pool } from 'pg';
import type {
  AppFontId,
  AppThemeId,
  BgAnimationId,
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
} from '../../src/types/portal';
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
} from '../../src/utils/portalLogic';

interface NetlifyEvent {
  httpMethod: string;
  path: string;
  rawUrl?: string;
  queryStringParameters?: Record<string, string | undefined> | null;
  headers?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
}

interface NetlifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

let cachedPool: Pool | null = null;
let schemaInitialized = false;

function hasPostgresEnv(): boolean {
  return Boolean(
    process.env.DB_HOST &&
      process.env.DB_USER &&
      process.env.DB_PASSWORD &&
      process.env.DB_NAME,
  );
}

function getPool(): Pool {
  if (!cachedPool) {
    cachedPool = new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
    cachedPool.on('error', (err) => {
      console.error('Idle PostgreSQL pool client error:', err);
    });
  }
  return cachedPool;
}

async function ensureSchema(pool: Pool): Promise<void> {
  if (schemaInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS portal_schools (
      school_id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      npsn TEXT NOT NULL UNIQUE,
      admin_email TEXT NOT NULL UNIQUE,
      public_data JSONB NOT NULL,
      private_admin JSONB NOT NULL,
      password_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS portal_students (
      student_id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL REFERENCES portal_schools(school_id) ON DELETE CASCADE,
      nisn TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, nisn)
    );

    CREATE INDEX IF NOT EXISTS idx_portal_students_school_updated
      ON portal_students (school_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS portal_sync_logs (
      log_id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_portal_sync_logs_updated
      ON portal_sync_logs (updated_at DESC);

    CREATE TABLE IF NOT EXISTS portal_global_config (
      id TEXT PRIMARY KEY,
      config JSONB NOT NULL,
      super_admin_hash TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  schemaInitialized = true;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(process.env.DB_PASSWORD || 'portal-kelulusan-fallback-key')
    .digest('hex');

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

interface SessionPayload {
  role: 'super_admin' | 'school_admin';
  schoolId?: string;
  email?: string;
  exp: number;
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 8 * 60 * 60 * 1000,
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

function jsonResponse(statusCode: number, data: unknown): NetlifyResponse {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(data),
  };
}

function getHeader(headers: Record<string, string | undefined> | null | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v) return v;
  }
  return '';
}

function getSessionFromEvent(event: NetlifyEvent): SessionPayload | null {
  const auth = getHeader(event.headers, 'authorization');
  if (!auth.startsWith('Bearer ')) return null;
  return verifySessionToken(auth.slice(7).trim());
}

function normalizeRoute(rawPath: string): string {
  let p = rawPath || '/';
  p = p.replace(/^\/\.netlify\/functions\/portal-api/, '');
  p = p.replace(/^\/api/, '');
  if (!p.startsWith('/')) p = `/${p}`;
  return p.replace(/\/+$/, '') || '/';
}

function defaultGlobalConfig(): PlatformGlobalConfig {
  return {
    defaultAppsScriptUrl: '',
    templateSpreadsheetUrl: 'https://docs.google.com/spreadsheets/',
    announcementYear: '2025/2026',
    maintenanceMode: false,
    appLogoUrl: '',
    themeId: 'executive-navy',
    fontId: 'editorial',
    animationId: 'aurora-mesh',
    updatedAt: new Date().toISOString(),
  };
}

async function getGlobalConfigRow(pool: Pool): Promise<{
  config: PlatformGlobalConfig;
  superAdminHash: string | null;
}> {
  const res = await pool.query(
    `SELECT config, super_admin_hash FROM portal_global_config WHERE id = $1 LIMIT 1`,
    ['global'],
  );
  if (res.rows.length === 0) {
    const cfg = defaultGlobalConfig();
    await pool.query(
      `INSERT INTO portal_global_config (id, config, super_admin_hash, updated_at)
       VALUES ($1, $2::jsonb, NULL, NOW())
       ON CONFLICT (id) DO NOTHING`,
      ['global', JSON.stringify(cfg)],
    );
    return { config: cfg, superAdminHash: null };
  }
  return {
    config: { ...defaultGlobalConfig(), ...(res.rows[0].config as Partial<PlatformGlobalConfig>) },
    superAdminHash: (res.rows[0].super_admin_hash as string | null) ?? null,
  };
}

async function getSchoolStudents(pool: Pool, schoolId: string): Promise<StudentRecord[]> {
  const res = await pool.query(
    `SELECT data FROM portal_students WHERE school_id = $1 ORDER BY updated_at DESC`,
    [schoolId],
  );
  return res.rows.map((r) => r.data as StudentRecord);
}

async function serializeSchoolRow(
  pool: Pool,
  row: { public_data: SchoolPublic; private_admin: SchoolAdminPrivate; password_hash: string | null },
  preloadedStudents?: StudentRecord[],
): Promise<SchoolWithAdmin> {
  const students = preloadedStudents ?? (await getSchoolStudents(pool, row.public_data.schoolId));
  return {
    ...row.public_data,
    admin: {
      ...row.private_admin,
      hasPassword: Boolean(row.password_hash),
    },
    stats: computeSchoolStats(students),
  };
}

async function insertSyncLog(pool: Pool, log: SyncAuditLog): Promise<void> {
  await pool.query(
    `INSERT INTO portal_sync_logs (log_id, school_id, data, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (log_id) DO NOTHING`,
    [log.logId, log.schoolId, JSON.stringify(log)],
  );
}

function futureLocalIso(daysAhead = 7): string {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T10:00:00`;
}

export const handler = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const method = (event.httpMethod || 'GET').toUpperCase();
  const route = normalizeRoute(event.path);
  const qs = event.queryStringParameters || {};
  let body: Record<string, unknown> = {};
  if (event.body) {
    try {
      const raw = event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf8')
        : event.body;
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return jsonResponse(400, { ok: false, error: 'Format payload JSON tidak valid.' });
    }
  }

  // =========================================================================
  // STATELESS SERVERLESS PROXY ROUTES (Work on Netlify even without DB_HOST)
  // =========================================================================
  if (route === '/super-admin/test-apps-script' && method === 'POST') {
    const authHeader = getHeader(event.headers, 'authorization');
    if (!authHeader.startsWith('Bearer ') || authHeader.slice(7).trim().length < 6) {
      return jsonResponse(401, { ok: false, error: 'Sesi Super Admin diperlukan untuk menguji koneksi Apps Script.' });
    }
    if (hasPostgresEnv()) {
      const session = getSessionFromEvent(event);
      if (!session || session.role !== 'super_admin') {
        return jsonResponse(403, { ok: false, error: 'Akses ditolak. Hanya Super Admin yang dapat menguji koneksi.' });
      }
    }

    const targetUrl = String(body.appsScriptUrl || '').trim();
    const check = validateAppsScriptUrl(targetUrl);
    if (!check.valid) {
      return jsonResponse(400, { ok: false, error: check.reason || 'URL Apps Script tidak valid.' });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const healthUrl = new URL(targetUrl);
      healthUrl.searchParams.set('action', 'health');
      const resp = await fetch(healthUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!resp.ok) {
        return jsonResponse(502, {
          ok: false,
          error: `Endpoint Google Apps Script merespons HTTP ${resp.status}. Pastikan Web App di-deploy dengan akses "Anyone" (Siapa saja).`,
        });
      }
      const rawText = await resp.text();
      let remoteResponse: unknown = { raw: rawText.slice(0, 500) };
      try {
        remoteResponse = JSON.parse(rawText);
      } catch {
        if (rawText.toLowerCase().includes('accounts.google.com') || rawText.toLowerCase().includes('servicelogin')) {
          return jsonResponse(502, {
            ok: false,
            error: 'Apps Script meminta login Google. Ubah pengaturan Deploy Web App menjadi "Who has access: Anyone".',
          });
        }
      }
      return jsonResponse(200, { ok: true, remoteResponse });
    } catch (err) {
      return jsonResponse(502, {
        ok: false,
        error: `Koneksi Apps Script gagal: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  const drivePhotoMatch = /^\/public\/drive-photo\/([a-zA-Z0-9_-]{10,80})$/.exec(route);
  if (drivePhotoMatch && method === 'GET') {
    const fileId = drivePhotoMatch[1];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const upstream = await fetch(`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w640`, {
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!upstream.ok) {
        return jsonResponse(404, { ok: false, error: 'Foto tidak ditemukan atau belum dibagikan publik.' });
      }
      const ct = upstream.headers.get('content-type') || 'image/jpeg';
      if (!ct.startsWith('image/')) {
        return jsonResponse(404, { ok: false, error: 'Berkas Drive bukan gambar publik.' });
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      return {
        statusCode: 200,
        headers: {
          'Content-Type': ct,
          'Cache-Control': 'public, max-age=3600',
        },
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    } catch {
      return jsonResponse(502, { ok: false, error: 'Gagal memuat foto dari Google Drive.' });
    } finally {
      clearTimeout(timeout);
    }
  }

  const driveSklMatch = /^\/public\/drive-skl\/([a-zA-Z0-9_-]{10,80})$/.exec(route);
  if (driveSklMatch && method === 'GET') {
    const fileId = driveSklMatch[1];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const upstream = await fetch(
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
        { redirect: 'follow', signal: controller.signal },
      );
      if (!upstream.ok) {
        return jsonResponse(404, { ok: false, error: 'Dokumen SKL PDF tidak ditemukan atau belum publik.' });
      }
      const ct = upstream.headers.get('content-type') || 'application/pdf';
      const buf = Buffer.from(await upstream.arrayBuffer());
      return {
        statusCode: 200,
        headers: {
          'Content-Type': ct.includes('pdf') ? 'application/pdf' : 'application/octet-stream',
          'Content-Disposition': `attachment; filename="SKL_${fileId}.pdf"`,
          'Cache-Control': 'no-store',
        },
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    } catch {
      return jsonResponse(502, { ok: false, error: 'Gagal mengunduh berkas SKL dari Google Drive.' });
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!hasPostgresEnv()) {
    return jsonResponse(503, {
      ok: false,
      fallback: true,
      error: 'Konfigurasi database PostgreSQL (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME) belum diatur.',
    });
  }

  try {
    const pool = getPool();
    await ensureSchema(pool);

    // =========================================================================
    // 0. DELTA SYNC ENDPOINT (GET /sync?since=<ISO_timestamp>)
    // =========================================================================
    if (route === '/sync' && method === 'GET') {
      const sinceRaw = (qs.since || '').trim();
      const sinceDate = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw) : null;
      const slugFilter = (qs.slug || '').trim().toLowerCase();

      let schoolsRows: { public_data: SchoolPublic }[] = [];
      if (slugFilter) {
        const res = await pool.query(
          `SELECT public_data FROM portal_schools WHERE LOWER(slug) = $1 LIMIT 1`,
          [slugFilter],
        );
        schoolsRows = res.rows;
      } else if (sinceDate) {
        const res = await pool.query(
          `SELECT public_data FROM portal_schools WHERE updated_at > $1 ORDER BY updated_at DESC`,
          [sinceDate.toISOString()],
        );
        schoolsRows = res.rows;
      } else {
        const res = await pool.query(
          `SELECT public_data FROM portal_schools ORDER BY updated_at DESC`,
        );
        schoolsRows = res.rows;
      }

      const { config } = await getGlobalConfigRow(pool);
      return jsonResponse(200, {
        ok: true,
        serverTime: new Date().toISOString(),
        since: sinceDate ? sinceDate.toISOString() : null,
        schools: schoolsRows.map((r) => r.public_data),
        globalConfig: {
          appLogoUrl: config.appLogoUrl || '',
          announcementYear: config.announcementYear,
          maintenanceMode: config.maintenanceMode,
          themeId: config.themeId || 'executive-navy',
          fontId: config.fontId || 'editorial',
          animationId: config.animationId || 'aurora-mesh',
          updatedAt: config.updatedAt,
        },
      });
    }

    // =========================================================================
    // 1. PUBLIC ENDPOINTS
    // =========================================================================
    if (route === '/public/config' && method === 'GET') {
      const { config } = await getGlobalConfigRow(pool);
      return jsonResponse(200, {
        ok: true,
        appLogoUrl: config.appLogoUrl || '',
        announcementYear: config.announcementYear,
        maintenanceMode: config.maintenanceMode,
        themeId: config.themeId || 'executive-navy',
        fontId: config.fontId || 'editorial',
        animationId: config.animationId || 'aurora-mesh',
        updatedAt: config.updatedAt,
      });
    }

    if (route === '/appearance' && method === 'PUT') {
      const session = getSessionFromEvent(event);
      if (!session || (session.role !== 'super_admin' && session.role !== 'school_admin')) {
        return jsonResponse(401, { ok: false, error: 'Sesi admin diperlukan untuk menyimpan tampilan.' });
      }
      const { config } = await getGlobalConfigRow(pool);
      const nextCfg: PlatformGlobalConfig = {
        ...config,
        themeId: (typeof body.themeId === 'string' && body.themeId.trim() ? body.themeId.trim() : config.themeId || 'executive-navy') as AppThemeId,
        fontId: (typeof body.fontId === 'string' && body.fontId.trim() ? body.fontId.trim() : config.fontId || 'editorial') as AppFontId,
        animationId: (typeof body.animationId === 'string' && body.animationId.trim() ? body.animationId.trim() : config.animationId || 'aurora-mesh') as BgAnimationId,
        updatedAt: new Date().toISOString(),
      };
      await pool.query(
        `UPDATE portal_global_config SET config = $1::jsonb, updated_at = NOW() WHERE id = 'global'`,
        [JSON.stringify(nextCfg)],
      );
      return jsonResponse(200, { ok: true, globalConfig: nextCfg });
    }

    if (route === '/public/schools' && method === 'GET') {
      const slug = (qs.slug || '').trim().toLowerCase();
      if (slug) {
        const res = await pool.query(
          `SELECT public_data FROM portal_schools WHERE LOWER(slug) = $1 LIMIT 1`,
          [slug],
        );
        if (res.rows.length === 0) {
          return jsonResponse(404, { ok: false, error: 'Sekolah tidak ditemukan.' });
        }
        return jsonResponse(200, { ok: true, school: res.rows[0].public_data });
      }
      const res = await pool.query(
        `SELECT public_data FROM portal_schools WHERE public_data->>'status' = 'Approved' ORDER BY updated_at DESC`,
      );
      const { config } = await getGlobalConfigRow(pool);
      return jsonResponse(200, {
        ok: true,
        announcementYear: config.announcementYear,
        schools: res.rows.map((r) => r.public_data),
      });
    }

    if (route === '/public/verify-student' && method === 'POST') {
      const schoolId = String(body.schoolId || '').trim();
      const res = await pool.query(
        `SELECT public_data FROM portal_schools WHERE school_id = $1 LIMIT 1`,
        [schoolId],
      );
      if (res.rows.length === 0) {
        return jsonResponse(404, { ok: false, reason: 'not_found', message: 'Sekolah tidak ditemukan.' });
      }
      const school = res.rows[0].public_data as SchoolPublic;
      const students = await getSchoolStudents(pool, schoolId);
      const verification = verifyStudentCredentials(school, students, {
        identifier: String(body.identifier || ''),
        birthDate: typeof body.birthDate === 'string' ? body.birthDate : undefined,
        examToken: typeof body.examToken === 'string' ? body.examToken : undefined,
      });

      if (!verification.ok) {
        const messages: Record<string, string> = {
          pending: 'Sekolah ini masih menunggu verifikasi Super Admin.',
          suspended: 'Portal pengumuman sekolah sedang ditangguhkan.',
          locked: 'Pengumuman kelulusan masih dikunci oleh Admin Sekolah.',
          countdown: 'Pengumuman kelulusan belum dibuka. Mohon tunggu hingga hitung mundur selesai.',
          invalid_credentials:
            'Data tidak cocok. Periksa kembali NISN/NIS serta Tanggal Lahir atau Token Ujian Anda.',
        };
        return jsonResponse(verification.reason === 'invalid_credentials' ? 401 : 403, {
          ok: false,
          reason: verification.reason,
          message: messages[verification.reason] || 'Verifikasi gagal.',
          releaseState: verification.releaseState,
          school,
        });
      }

      return jsonResponse(200, {
        ok: true,
        reason: 'open',
        releaseState: verification.releaseState,
        school,
        student: verification.student,
      });
    }

    if (route === '/public/register-school' && method === 'POST') {
      const name = String(body.name || '').trim();
      const jenjang = String(body.jenjang || 'SMA/MA').trim() as Jenjang;
      const npsn = String(body.npsn || '').trim();
      const address = String(body.address || '').trim();
      const city = String(body.city || '').trim();
      const province = String(body.province || '').trim();
      const principalName = String(body.principalName || '').trim();
      const principalNip = String(body.principalNip || '').trim();
      const adminName = String(body.adminName || '').trim();
      const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
      const adminWhatsapp = String(body.adminWhatsapp || '').trim();
      const adminPassword = String(body.adminPassword || '');
      const logoUrl = String(body.logoUrl || '').trim();
      const regionalLogoUrl = String(body.regionalLogoUrl || '').trim();

      if (name.length < 3 || !/^[0-9]{8,12}$/.test(npsn) || city.length < 2 || province.length < 2) {
        return jsonResponse(400, { ok: false, error: 'Lengkapi Nama Resmi Sekolah, NPSN (8–12 digit), Kota, dan Provinsi.' });
      }
      if (adminName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminPassword.length < 8) {
        return jsonResponse(400, { ok: false, error: 'Nama, Email resmi valid, dan Kata Sandi Admin (min. 8 karakter) wajib diisi.' });
      }
      if ((logoUrl && !validateSafeImageUrl(logoUrl)) || (regionalLogoUrl && !validateSafeImageUrl(regionalLogoUrl))) {
        return jsonResponse(400, { ok: false, error: 'Format logo harus gambar PNG/JPG/WebP atau URL HTTPS valid.' });
      }

      const dupCheck = await pool.query(
        `SELECT npsn, admin_email FROM portal_schools WHERE npsn = $1 OR LOWER(admin_email) = $2 LIMIT 1`,
        [npsn, adminEmail],
      );
      if (dupCheck.rows.length > 0) {
        const msg =
          dupCheck.rows[0].npsn === npsn
            ? `Sekolah dengan NPSN ${npsn} sudah terdaftar.`
            : `Email admin ${adminEmail} sudah digunakan.`;
        return jsonResponse(409, { ok: false, error: msg });
      }

      const baseSlug = slugifySchoolName(name) || `sekolah-${npsn}`;
      let slug = baseSlug;
      let suffix = 1;
      while (true) {
        const check = await pool.query(`SELECT 1 FROM portal_schools WHERE slug = $1 LIMIT 1`, [slug]);
        if (check.rows.length === 0) break;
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
        sklMode: 'auto',
        sklDriveFolderUrl: '',
        status: 'Pending',
        timezone: 'WIB',
        releaseAt: futureLocalIso(7),
        isReleaseLocked: true,
        loginMethod: 'dob',
        letterHeaderTitle: `DINAS PENDIDIKAN ${province.toUpperCase()}`,
        letterHeaderSubtitle: `${address ? `${address}, ` : ''}${city}, ${province} · NPSN ${npsn}`,
        letterNumberPrefix: `421/SKL-${new Date().getFullYear()}`,
        letterCity: city,
        signerTitle: 'Kepala Sekolah',
        passMessage:
          'Selamat atas kelulusan Anda. Surat Keterangan Kelulusan ini dapat diunduh sebagai bukti resmi sementara.',
        failMessage: 'Harap menghubungi pihak sekolah / bagian kurikulum untuk tindak lanjut.',
        pendingMessage: 'Data kelulusan Anda sedang dalam proses verifikasi oleh panitia sekolah.',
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
        spreadsheetId: '',
        appsScriptUrl: '',
        updatedAt: nowIso,
      };

      await pool.query(
        `INSERT INTO portal_schools (school_id, slug, npsn, admin_email, public_data, private_admin, password_hash, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, NOW(), NOW())`,
        [
          schoolId,
          slug,
          npsn,
          adminEmail,
          JSON.stringify(publicData),
          JSON.stringify(privateAdmin),
          hashPassword(adminPassword),
        ],
      );

      return jsonResponse(201, {
        ok: true,
        school: publicData,
        message:
          'Pendaftaran sekolah berhasil dikirim dengan status Menunggu Verifikasi (Pending). Anda dapat masuk ke Panel Admin Sekolah setelah Super Admin menyetujui pendaftaran ini.',
      });
    }

    // =========================================================================
    // 2. AUTHENTICATION ENDPOINTS
    // =========================================================================
    if (route === '/auth/school-admin/login' && method === 'POST') {
      const emailOrNpsn = String(body.emailOrNpsn || '').trim().toLowerCase();
      const password = String(body.password || '');
      const res = await pool.query(
        `SELECT public_data, private_admin, password_hash FROM portal_schools
         WHERE LOWER(admin_email) = $1 OR LOWER(npsn) = $1 LIMIT 1`,
        [emailOrNpsn],
      );
      if (
        res.rows.length === 0 ||
        !res.rows[0].password_hash ||
        !verifyPassword(password, res.rows[0].password_hash)
      ) {
        return jsonResponse(401, { ok: false, error: 'Kredensial Admin Sekolah tidak valid.' });
      }
      const row = res.rows[0];
      if (row.public_data.status === 'Pending') {
        return jsonResponse(403, { ok: false, error: 'Pendaftaran sekolah masih berstatus Pending.' });
      }
      if (row.public_data.status === 'Suspended') {
        return jsonResponse(403, { ok: false, error: 'Akses sekolah Anda sedang Ditangguhkan (Suspended).' });
      }

      const token = signSessionToken({
        role: 'school_admin',
        schoolId: row.public_data.schoolId,
        email: row.private_admin.adminEmail,
      });

      return jsonResponse(200, {
        ok: true,
        token,
        school: await serializeSchoolRow(pool, row),
      });
    }

    if (route === '/auth/school-admin/reset-password' && method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const npsn = String(body.npsn || '').trim();
      const newPassword = String(body.newPassword || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9]{8,12}$/.test(npsn) || newPassword.length < 8) {
        return jsonResponse(400, { ok: false, error: 'Masukkan Email resmi, NPSN (8–12 digit), dan kata sandi baru minimal 8 karakter.' });
      }
      const res = await pool.query(
        `SELECT school_id, public_data, private_admin FROM portal_schools
         WHERE LOWER(admin_email) = $1 AND npsn = $2 LIMIT 1`,
        [email, npsn],
      );
      if (res.rows.length === 0) {
        return jsonResponse(401, { ok: false, error: 'Kombinasi Email dan NPSN tidak cocok dengan data sekolah terdaftar.' });
      }
      const row = res.rows[0];
      const nextPrivate = { ...row.private_admin, updatedAt: new Date().toISOString() };
      await pool.query(
        `UPDATE portal_schools SET password_hash = $1, private_admin = $2::jsonb, updated_at = NOW() WHERE school_id = $3`,
        [hashPassword(newPassword), JSON.stringify(nextPrivate), row.school_id],
      );
      return jsonResponse(200, {
        ok: true,
        message: `Kata sandi Admin Sekolah untuk ${row.public_data.name} berhasil diperbarui.`,
      });
    }

    if (route === '/auth/super-admin/status' && method === 'GET') {
      const envConfigured = Boolean((process.env.SUPER_ADMIN_PASSCODE || '').trim());
      const { superAdminHash } = await getGlobalConfigRow(pool);
      return jsonResponse(200, {
        ok: true,
        envConfigured,
        requiresInitialClaim: !envConfigured && !superAdminHash,
      });
    }

    if (route === '/auth/super-admin/claim' && method === 'POST') {
      const envConfigured = Boolean((process.env.SUPER_ADMIN_PASSCODE || '').trim());
      const { superAdminHash } = await getGlobalConfigRow(pool);
      if (envConfigured || superAdminHash) {
        return jsonResponse(409, { ok: false, error: 'Kata sandi Super Admin sudah ditetapkan.' });
      }
      const passcode = String(body.passcode || '');
      if (passcode.length < 8) {
        return jsonResponse(400, { ok: false, error: 'Kata sandi Super Admin minimal 8 karakter.' });
      }
      await pool.query(
        `UPDATE portal_global_config SET super_admin_hash = $1, updated_at = NOW() WHERE id = 'global'`,
        [hashPassword(passcode)],
      );
      return jsonResponse(201, {
        ok: true,
        token: signSessionToken({ role: 'super_admin' }),
        message: 'Kata sandi Super Admin berhasil diaktifkan.',
      });
    }

    if (route === '/auth/super-admin/login' && method === 'POST') {
      const passcode = String(body.passcode || '');
      const envPass = (process.env.SUPER_ADMIN_PASSCODE || '').trim();
      const { superAdminHash } = await getGlobalConfigRow(pool);
      let isValid = false;
      if (envPass) isValid = timingSafeCompareStrings(passcode, envPass);
      else if (superAdminHash) isValid = verifyPassword(passcode, superAdminHash);
      if (!isValid) {
        return jsonResponse(401, { ok: false, error: 'Kata sandi Super Admin tidak valid.' });
      }
      return jsonResponse(200, { ok: true, token: signSessionToken({ role: 'super_admin' }) });
    }

    // =========================================================================
    // 3. SCHOOL ADMIN ENDPOINTS (Strictly Tenant-Scoped)
    // =========================================================================
    const session = getSessionFromEvent(event);

    if (route.startsWith('/school-admin/')) {
      if (!session || session.role !== 'school_admin' || !session.schoolId) {
        return jsonResponse(403, { ok: false, error: 'Sesi Admin Sekolah diperlukan.' });
      }
      const schoolId = session.schoolId;
      const schRes = await pool.query(
        `SELECT public_data, private_admin, password_hash FROM portal_schools WHERE school_id = $1 LIMIT 1`,
        [schoolId],
      );
      if (schRes.rows.length === 0) {
        return jsonResponse(404, { ok: false, error: 'Sekolah tidak ditemukan.' });
      }
      const schRow = schRes.rows[0];

      if (route === '/school-admin/dashboard' && method === 'GET') {
        const students = await getSchoolStudents(pool, schoolId);
        const logsRes = await pool.query(
          `SELECT data FROM portal_sync_logs WHERE school_id = $1 ORDER BY updated_at DESC LIMIT 30`,
          [schoolId],
        );
        return jsonResponse(200, {
          ok: true,
          school: await serializeSchoolRow(pool, schRow, students),
          students,
          stats: computeSchoolStats(students),
          syncLogs: logsRes.rows.map((r) => r.data as SyncAuditLog),
        });
      }

      if (route === '/school-admin/students' && method === 'POST') {
        const nisn = String(body.nisn || '').trim();
        const name = String(body.name || '').trim();
        const className = String(body.className || '').trim();
        const birthDate = String(body.birthDate || '').trim();
        if (!/^[a-zA-Z0-9-]{4,20}$/.test(nisn) || name.length < 2 || !className || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
          return jsonResponse(400, { ok: false, error: 'NISN, Nama, Kelas, dan Tanggal Lahir wajib valid.' });
        }
        const photoUrl = String(body.photoUrl || '').trim();
        const sklDriveUrl = String(body.sklDriveUrl || '').trim();
        if ((photoUrl && !validateSafeImageUrl(photoUrl)) || (sklDriveUrl && !validateSafeDocumentUrl(sklDriveUrl))) {
          return jsonResponse(400, { ok: false, error: 'URL foto atau tautan SKL Drive tidak valid.' });
        }

        const nowIso = new Date().toISOString();
        const created: StudentRecord = {
          schoolId,
          studentId: `st-${schoolId}-${crypto.randomBytes(4).toString('hex')}`,
          nisn,
          nis: String(body.nis || '').trim().slice(0, 24),
          name: name.slice(0, 140),
          className: className.slice(0, 40),
          major: String(body.major || '').trim().slice(0, 80),
          birthPlace: String(body.birthPlace || '').trim().slice(0, 80),
          birthDate,
          examToken: String(body.examToken || '').trim().slice(0, 40),
          status: normalizeGraduationStatus(body.status),
          averageScore:
            body.averageScore === '' || body.averageScore === null || body.averageScore === undefined
              ? null
              : Math.round(Number(body.averageScore) * 100) / 100,
          sklNumber: String(body.sklNumber || '').trim().slice(0, 80),
          notes: String(body.notes || '').trim().slice(0, 400),
          photoUrl: photoUrl.slice(0, 260_000),
          sklDriveFileId: String(body.sklDriveFileId || '').trim().slice(0, 120) || undefined,
          sklDriveUrl: sklDriveUrl.slice(0, 400) || undefined,
          updatedAt: nowIso,
        };

        try {
          await pool.query(
            `INSERT INTO portal_students (student_id, school_id, nisn, data, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, NOW())`,
            [created.studentId, schoolId, created.nisn, JSON.stringify(created)],
          );
        } catch (err: unknown) {
          if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
            return jsonResponse(409, { ok: false, error: `Siswa dengan NISN ${nisn} sudah terdaftar.` });
          }
          throw err;
        }

        const students = await getSchoolStudents(pool, schoolId);
        await insertSyncLog(pool, {
          logId: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          schoolId,
          schoolName: schRow.public_data.name,
          actorUid: schRow.public_data.ownerUid,
          direction: 'auto_sync',
          recordCount: students.length,
          status: 'success',
          message: `Auto-sync: Siswa baru ${created.name} (${created.nisn}) tersimpan.`,
          createdAt: nowIso,
        });

        return jsonResponse(201, { ok: true, student: created, stats: computeSchoolStats(students) });
      }

      const studentMatch = /^\/school-admin\/students\/([^/]+)$/.exec(route);
      if (studentMatch && method === 'PUT') {
        const studentId = decodeURIComponent(studentMatch[1]);
        const curRes = await pool.query(
          `SELECT data FROM portal_students WHERE student_id = $1 AND school_id = $2 LIMIT 1`,
          [studentId, schoolId],
        );
        if (curRes.rows.length === 0) {
          return jsonResponse(404, { ok: false, error: 'Data siswa tidak ditemukan.' });
        }
        const existing = curRes.rows[0].data as StudentRecord;
        const nextPhoto = body.photoUrl !== undefined ? String(body.photoUrl || '').trim() : existing.photoUrl || '';
        const nextSklUrl = body.sklDriveUrl !== undefined ? String(body.sklDriveUrl || '').trim() : existing.sklDriveUrl || '';
        if ((nextPhoto && !validateSafeImageUrl(nextPhoto)) || (nextSklUrl && !validateSafeDocumentUrl(nextSklUrl))) {
          return jsonResponse(400, { ok: false, error: 'Format foto atau tautan SKL Drive tidak valid.' });
        }

        const updated: StudentRecord = {
          ...existing,
          schoolId,
          nisn: String(body.nisn ?? existing.nisn).trim(),
          nis: String(body.nis ?? existing.nis).trim().slice(0, 24),
          name: String(body.name ?? existing.name).trim().slice(0, 140),
          className: String(body.className ?? existing.className).trim().slice(0, 40),
          major: String(body.major ?? existing.major).trim().slice(0, 80),
          birthPlace: String(body.birthPlace ?? existing.birthPlace).trim().slice(0, 80),
          birthDate: String(body.birthDate ?? existing.birthDate).trim(),
          examToken: String(body.examToken ?? existing.examToken).trim().slice(0, 40),
          status: normalizeGraduationStatus(body.status ?? existing.status),
          averageScore:
            body.averageScore === '' || body.averageScore === null
              ? null
              : body.averageScore !== undefined
                ? Math.round(Number(body.averageScore) * 100) / 100
                : existing.averageScore,
          sklNumber: String(body.sklNumber ?? existing.sklNumber).trim().slice(0, 80),
          notes: String(body.notes ?? existing.notes).trim().slice(0, 400),
          photoUrl: nextPhoto.slice(0, 260_000),
          sklDriveFileId:
            body.sklDriveFileId !== undefined
              ? String(body.sklDriveFileId || '').trim().slice(0, 120) || undefined
              : existing.sklDriveFileId,
          sklDriveUrl: nextSklUrl.slice(0, 400) || undefined,
          updatedAt: new Date().toISOString(),
        };

        await pool.query(
          `UPDATE portal_students SET nisn = $1, data = $2::jsonb, updated_at = NOW()
           WHERE student_id = $3 AND school_id = $4`,
          [updated.nisn, JSON.stringify(updated), studentId, schoolId],
        );

        const students = await getSchoolStudents(pool, schoolId);
        return jsonResponse(200, { ok: true, student: updated, stats: computeSchoolStats(students) });
      }

      if (studentMatch && method === 'DELETE') {
        const studentId = decodeURIComponent(studentMatch[1]);
        await pool.query(
          `DELETE FROM portal_students WHERE student_id = $1 AND school_id = $2`,
          [studentId, schoolId],
        );
        const students = await getSchoolStudents(pool, schoolId);
        return jsonResponse(200, { ok: true, stats: computeSchoolStats(students) });
      }

      if (route === '/school-admin/students/import' && method === 'POST') {
        const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
        const replaceAll = Boolean(body.replaceAll);
        const parsed = parseStudentRowsFromRawObjects(rawRows, schoolId);
        if (parsed.valid.length === 0) {
          return jsonResponse(400, { ok: false, error: 'Seluruh baris gagal validasi.', errors: parsed.errors });
        }

        if (replaceAll) {
          await pool.query(`DELETE FROM portal_students WHERE school_id = $1`, [schoolId]);
        }

        for (const incoming of parsed.valid) {
          await pool.query(
            `INSERT INTO portal_students (student_id, school_id, nisn, data, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, NOW())
             ON CONFLICT (school_id, nisn) DO UPDATE
               SET data = EXCLUDED.data, updated_at = NOW()`,
            [incoming.studentId, schoolId, incoming.nisn, JSON.stringify(incoming)],
          );
        }

        const students = await getSchoolStudents(pool, schoolId);
        const nowIso = new Date().toISOString();
        const logEntry: SyncAuditLog = {
          logId: `log-${Date.now()}`,
          schoolId,
          schoolName: schRow.public_data.name,
          actorUid: schRow.public_data.ownerUid,
          direction: 'import_file',
          recordCount: parsed.valid.length,
          status: 'success',
          message: `Impor massal tersimpan (${parsed.valid.length} siswa).`,
          createdAt: nowIso,
        };
        await insertSyncLog(pool, logEntry);

        return jsonResponse(200, {
          ok: true,
          importedCount: parsed.valid.length,
          errors: parsed.errors,
          students,
          stats: computeSchoolStats(students),
          log: logEntry,
        });
      }

      if (route === '/school-admin/settings' && method === 'PUT') {
        const p: SchoolPublic = { ...schRow.public_data };
        const priv: SchoolAdminPrivate = { ...schRow.private_admin };

        if (body.logoUrl !== undefined && body.logoUrl !== '' && !validateSafeImageUrl(String(body.logoUrl))) {
          return jsonResponse(400, { ok: false, error: 'Format logo sekolah tidak valid.' });
        }
        if (body.regionalLogoUrl !== undefined && body.regionalLogoUrl !== '' && !validateSafeImageUrl(String(body.regionalLogoUrl))) {
          return jsonResponse(400, { ok: false, error: 'Format logo provinsi/kabupaten tidak valid.' });
        }
        if (body.principalSignatureUrl !== undefined && body.principalSignatureUrl !== '' && !validateSafeImageUrl(String(body.principalSignatureUrl))) {
          return jsonResponse(400, { ok: false, error: 'Format tanda tangan tidak valid.' });
        }
        if (body.schoolStampUrl !== undefined && body.schoolStampUrl !== '' && !validateSafeImageUrl(String(body.schoolStampUrl))) {
          return jsonResponse(400, { ok: false, error: 'Format cap sekolah tidak valid.' });
        }

        if (typeof body.name === 'string' && body.name.trim().length >= 3) p.name = body.name.trim().slice(0, 140);
        if (typeof body.address === 'string') p.address = body.address.trim().slice(0, 240);
        if (typeof body.city === 'string' && body.city.trim().length >= 2) p.city = body.city.trim().slice(0, 100);
        if (typeof body.province === 'string' && body.province.trim().length >= 2) p.province = body.province.trim().slice(0, 100);
        if (typeof body.principalName === 'string') p.principalName = body.principalName.trim().slice(0, 120);
        if (typeof body.principalNip === 'string') p.principalNip = body.principalNip.trim().slice(0, 40);
        if (typeof body.principalSignatureUrl === 'string') p.principalSignatureUrl = body.principalSignatureUrl.trim().slice(0, 260_000);
        if (typeof body.schoolStampUrl === 'string') p.schoolStampUrl = body.schoolStampUrl.trim().slice(0, 260_000);
        if (typeof body.logoUrl === 'string') p.logoUrl = body.logoUrl.trim().slice(0, 260_000);
        if (typeof body.regionalLogoUrl === 'string') p.regionalLogoUrl = body.regionalLogoUrl.trim().slice(0, 260_000);
        if (['WIB', 'WITA', 'WIT'].includes(String(body.timezone))) p.timezone = body.timezone as TimezoneCode;
        if (typeof body.releaseAt === 'string' && body.releaseAt.trim().length >= 10) p.releaseAt = body.releaseAt.trim().slice(0, 40);
        if (typeof body.isReleaseLocked === 'boolean') p.isReleaseLocked = body.isReleaseLocked;
        if (body.unlockNow === true) {
          p.isReleaseLocked = false;
          if (parseReleaseDateMs(p.releaseAt, p.timezone) > Date.now()) {
            p.releaseAt = getCurrentSchoolLocalIso(p.timezone);
          }
        }
        if (['dob', 'token', 'both'].includes(String(body.loginMethod))) p.loginMethod = body.loginMethod as LoginMethod;
        if (['auto', 'drive'].includes(String(body.sklMode))) p.sklMode = body.sklMode as SklMode;
        if (typeof body.sklDriveFolderUrl === 'string') p.sklDriveFolderUrl = body.sklDriveFolderUrl.trim().slice(0, 400);
        if (typeof body.drivePhotoFolderUrl === 'string') p.drivePhotoFolderUrl = body.drivePhotoFolderUrl.trim().slice(0, 400);
        if (typeof body.letterHeaderTitle === 'string') p.letterHeaderTitle = body.letterHeaderTitle.trim().slice(0, 180);
        if (typeof body.letterHeaderSubtitle === 'string') p.letterHeaderSubtitle = body.letterHeaderSubtitle.trim().slice(0, 240);
        if (typeof body.letterNumberPrefix === 'string') p.letterNumberPrefix = body.letterNumberPrefix.trim().slice(0, 80);
        if (typeof body.letterCity === 'string') p.letterCity = body.letterCity.trim().slice(0, 100);
        if (typeof body.signerTitle === 'string') p.signerTitle = body.signerTitle.trim().slice(0, 100);
        if (typeof body.passMessage === 'string') p.passMessage = body.passMessage.trim().slice(0, 500);
        if (typeof body.failMessage === 'string') p.failMessage = body.failMessage.trim().slice(0, 500);
        if (typeof body.pendingMessage === 'string') p.pendingMessage = body.pendingMessage.trim().slice(0, 500);
        if (body.sklConfig && typeof body.sklConfig === 'object') {
          p.sklConfig = normalizeSklConfig(body.sklConfig, p);
        }
        const nowIso = new Date().toISOString();
        p.updatedAt = nowIso;
        p.lastSyncAt = nowIso;
        p.syncStatus = 'Synced';
        priv.updatedAt = nowIso;

        await pool.query(
          `UPDATE portal_schools SET public_data = $1::jsonb, private_admin = $2::jsonb, updated_at = NOW()
           WHERE school_id = $3`,
          [JSON.stringify(p), JSON.stringify(priv), schoolId],
        );

        return jsonResponse(200, {
          ok: true,
          school: await serializeSchoolRow(pool, { ...schRow, public_data: p, private_admin: priv }),
        });
      }

      if (
        (route === '/school-admin/students/sync-drive-photos' ||
          route === '/school-admin/students/sync-drive-skls') &&
        method === 'POST'
      ) {
        const isSkl = route.endsWith('/sync-drive-skls');
        const folderUrl = String(body.folderUrl || '').trim();
        const entries: DrivePhotoEntry[] = Array.isArray(body.entries)
          ? (body.entries as { fileId?: unknown; fileName?: unknown }[])
              .map((e) => ({
                fileId: String(e?.fileId || '').trim(),
                fileName: String(e?.fileName || '').trim(),
              }))
              .filter((e) => /^[a-zA-Z0-9_-]{10,120}$/.test(e.fileId) && e.fileName.length > 0)
          : [];

        const p: SchoolPublic = { ...schRow.public_data };
        if (folderUrl) {
          if (!extractGoogleDriveFolderId(folderUrl)) {
            return jsonResponse(400, { ok: false, error: 'Tautan folder Google Drive tidak valid.' });
          }
          if (isSkl) {
            p.sklDriveFolderUrl = folderUrl.slice(0, 400);
            p.sklMode = 'drive';
          } else {
            p.drivePhotoFolderUrl = folderUrl.slice(0, 400);
          }
        }

        const students = await getSchoolStudents(pool, schoolId);
        const matchRes = isSkl
          ? matchDriveSklsToStudents(students, entries, false)
          : matchDrivePhotosToStudents(students, entries, false);

        for (const st of matchRes.updatedStudents) {
          await pool.query(
            `UPDATE portal_students SET data = $1::jsonb, updated_at = NOW() WHERE student_id = $2 AND school_id = $3`,
            [JSON.stringify(st), st.studentId, schoolId],
          );
        }

        const nowIso = new Date().toISOString();
        p.updatedAt = nowIso;
        await pool.query(
          `UPDATE portal_schools SET public_data = $1::jsonb, updated_at = NOW() WHERE school_id = $2`,
          [JSON.stringify(p), schoolId],
        );

        const logEntry: SyncAuditLog = {
          logId: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          schoolId,
          schoolName: p.name,
          actorUid: p.ownerUid,
          direction: 'auto_sync',
          recordCount: matchRes.matchedCount,
          status: 'success',
          message: isSkl
            ? `Sinkronisasi SKL Drive (NISN): ${matchRes.matchedCount} siswa cocok.`
            : `Sinkronisasi Foto Drive (NISN): ${matchRes.matchedCount} siswa cocok.`,
          createdAt: nowIso,
        };
        await insertSyncLog(pool, logEntry);

        return jsonResponse(200, {
          ok: true,
          fetchedFromFolder: false,
          totalDriveFiles: entries.length,
          matchedCount: matchRes.matchedCount,
          unmatchedFiles: matchRes.unmatchedFiles.slice(0, 30),
          students: matchRes.updatedStudents,
          stats: computeSchoolStats(matchRes.updatedStudents),
          school: await serializeSchoolRow(pool, { ...schRow, public_data: p }, matchRes.updatedStudents),
          log: logEntry,
          message:
            matchRes.matchedCount > 0
              ? `Berhasil mencocokkan ${matchRes.matchedCount} berkas berdasarkan NISN.`
              : 'Belum ada berkas yang cocok dengan NISN siswa terdaftar.',
        });
      }
    }

    // =========================================================================
    // 4. SUPER ADMIN ENDPOINTS
    // =========================================================================
    if (route.startsWith('/super-admin/')) {
      if (!session || session.role !== 'super_admin') {
        return jsonResponse(403, { ok: false, error: 'Akses Super Admin diperlukan.' });
      }

      if (route === '/super-admin/overview' && method === 'GET') {
        const rowsRes = await pool.query(
          `SELECT public_data, private_admin, password_hash FROM portal_schools ORDER BY created_at DESC`,
        );
        const schools: SchoolWithAdmin[] = [];
        let totalStudents = 0;
        let totalLulus = 0;
        let approvedSchools = 0;
        let pendingSchools = 0;
        let suspendedSchools = 0;

        for (const r of rowsRes.rows) {
          const serialized = await serializeSchoolRow(pool, r);
          schools.push(serialized);
          if (serialized.status === 'Approved') approvedSchools++;
          else if (serialized.status === 'Pending') pendingSchools++;
          else suspendedSchools++;
          totalStudents += serialized.stats?.total || 0;
          totalLulus += serialized.stats?.lulus || 0;
        }

        const { config } = await getGlobalConfigRow(pool);
        const logsRes = await pool.query(
          `SELECT data FROM portal_sync_logs ORDER BY updated_at DESC LIMIT 60`,
        );

        return jsonResponse(200, {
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
          globalConfig: config,
          syncLogs: logsRes.rows.map((r) => r.data as SyncAuditLog),
        });
      }

      const statusMatch = /^\/super-admin\/schools\/([^/]+)\/status$/.exec(route);
      if (statusMatch && method === 'PATCH') {
        const schoolId = decodeURIComponent(statusMatch[1]);
        const res = await pool.query(
          `SELECT public_data, private_admin, password_hash FROM portal_schools WHERE school_id = $1 LIMIT 1`,
          [schoolId],
        );
        if (res.rows.length === 0) return jsonResponse(404, { ok: false, error: 'Sekolah tidak ditemukan.' });
        const row = res.rows[0];
        const nextStatus = body.status as SchoolStatus;
        if (!['Pending', 'Approved', 'Suspended'].includes(nextStatus)) {
          return jsonResponse(400, { ok: false, error: 'Status sekolah tidak valid.' });
        }
        const p: SchoolPublic = { ...row.public_data, status: nextStatus, updatedAt: new Date().toISOString() };
        await pool.query(
          `UPDATE portal_schools SET public_data = $1::jsonb, updated_at = NOW() WHERE school_id = $2`,
          [JSON.stringify(p), schoolId],
        );
        return jsonResponse(200, { ok: true, school: await serializeSchoolRow(pool, { ...row, public_data: p }) });
      }

      const schoolCrudMatch = /^\/super-admin\/schools\/([^/]+)$/.exec(route);
      if (schoolCrudMatch && method === 'PUT') {
        const schoolId = decodeURIComponent(schoolCrudMatch[1]);
        const res = await pool.query(
          `SELECT public_data, private_admin, password_hash FROM portal_schools WHERE school_id = $1 LIMIT 1`,
          [schoolId],
        );
        if (res.rows.length === 0) return jsonResponse(404, { ok: false, error: 'Sekolah tidak ditemukan.' });
        const row = res.rows[0];
        const p: SchoolPublic = {
          ...row.public_data,
          name: String(body.name ?? row.public_data.name).trim(),
          jenjang: (String(body.jenjang ?? row.public_data.jenjang).trim() || 'SMA/MA') as Jenjang,
          npsn: String(body.npsn ?? row.public_data.npsn).trim(),
          address: String(body.address ?? row.public_data.address).trim(),
          city: String(body.city ?? row.public_data.city).trim(),
          province: String(body.province ?? row.public_data.province).trim(),
          principalName: String(body.principalName ?? row.public_data.principalName).trim(),
          principalNip: String(body.principalNip ?? row.public_data.principalNip).trim(),
          status: ['Pending', 'Approved', 'Suspended'].includes(String(body.status))
            ? (body.status as SchoolStatus)
            : row.public_data.status,
          timezone: ['WIB', 'WITA', 'WIT'].includes(String(body.timezone))
            ? (body.timezone as TimezoneCode)
            : row.public_data.timezone,
          updatedAt: new Date().toISOString(),
        };
        const priv: SchoolAdminPrivate = {
          ...row.private_admin,
          adminName: String(body.adminName ?? row.private_admin.adminName).trim(),
          adminEmail: String(body.adminEmail ?? row.private_admin.adminEmail).trim().toLowerCase(),
          adminWhatsapp: String(body.adminWhatsapp ?? row.private_admin.adminWhatsapp).trim(),
          updatedAt: new Date().toISOString(),
        };
        const nextPwRaw = String(body.newPassword || body.adminPassword || '');
        const nextHash = nextPwRaw.length >= 8 ? hashPassword(nextPwRaw) : row.password_hash;

        await pool.query(
          `UPDATE portal_schools
           SET npsn = $1, admin_email = $2, public_data = $3::jsonb, private_admin = $4::jsonb, password_hash = $5, updated_at = NOW()
           WHERE school_id = $6`,
          [p.npsn, priv.adminEmail, JSON.stringify(p), JSON.stringify(priv), nextHash, schoolId],
        );

        return jsonResponse(200, {
          ok: true,
          message: `Akun sekolah ${p.name} berhasil diperbarui.`,
          school: await serializeSchoolRow(pool, { public_data: p, private_admin: priv, password_hash: nextHash }),
        });
      }

      if (schoolCrudMatch && method === 'DELETE') {
        const schoolId = decodeURIComponent(schoolCrudMatch[1]);
        const res = await pool.query(`DELETE FROM portal_schools WHERE school_id = $1 RETURNING public_data->>'name' AS name`, [schoolId]);
        if (res.rows.length === 0) return jsonResponse(404, { ok: false, error: 'Sekolah tidak ditemukan.' });
        await pool.query(`DELETE FROM portal_sync_logs WHERE school_id = $1`, [schoolId]);
        return jsonResponse(200, {
          ok: true,
          message: `Akun sekolah ${res.rows[0].name} beserta seluruh data siswanya telah dihapus.`,
        });
      }

      if (route === '/super-admin/global-config' && method === 'PUT') {
        const { config } = await getGlobalConfigRow(pool);
        const appLogoUrl =
          body.appLogoUrl !== undefined ? String(body.appLogoUrl || '').trim() : config.appLogoUrl || '';
        if (appLogoUrl && !validateSafeImageUrl(appLogoUrl)) {
          return jsonResponse(400, { ok: false, error: 'Format logo aplikasi tidak valid.' });
        }
        const nextCfg: PlatformGlobalConfig = {
          ...config,
          defaultAppsScriptUrl: String(body.defaultAppsScriptUrl ?? config.defaultAppsScriptUrl).trim(),
          templateSpreadsheetUrl: String(body.templateSpreadsheetUrl ?? config.templateSpreadsheetUrl).trim(),
          announcementYear: String(body.announcementYear ?? config.announcementYear).trim() || '2025/2026',
          maintenanceMode: Boolean(body.maintenanceMode),
          appLogoUrl: appLogoUrl.slice(0, 260_000),
          themeId: (typeof body.themeId === 'string' && body.themeId.trim() ? body.themeId.trim() : config.themeId || 'executive-navy') as AppThemeId,
          fontId: (typeof body.fontId === 'string' && body.fontId.trim() ? body.fontId.trim() : config.fontId || 'editorial') as AppFontId,
          animationId: (typeof body.animationId === 'string' && body.animationId.trim() ? body.animationId.trim() : config.animationId || 'aurora-mesh') as BgAnimationId,
          updatedAt: new Date().toISOString(),
        };
        await pool.query(
          `UPDATE portal_global_config SET config = $1::jsonb, updated_at = NOW() WHERE id = 'global'`,
          [JSON.stringify(nextCfg)],
        );
        return jsonResponse(200, { ok: true, globalConfig: nextCfg });
      }
    }

    return jsonResponse(404, { ok: false, error: 'Endpoint tidak ditemukan.' });
  } catch (err) {
    console.error('Netlify Function portal-api error:', err);
    return jsonResponse(500, {
      ok: false,
      error: 'Terjadi kesalahan pada layanan database. Silakan coba beberapa saat lagi.',
    });
  }
};
