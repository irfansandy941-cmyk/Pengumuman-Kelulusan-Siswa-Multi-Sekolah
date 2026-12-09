/**
 * Static-Host Fallback Engine (Netlify SPA Compatibility).
 * Aktif otomatis hanya apabila endpoint Express (/api/*) tidak tersedia (misalnya saat
 * aplikasi di-deploy sebagai situs statis di Netlify). Saat berjalan bersama server Express,
 * seluruh permintaan langsung diproses oleh server.ts.
 */
import type {
  AppFontId,
  AppThemeId,
  BgAnimationId,
  Jenjang,
  LoginMethod,
  PlatformGlobalConfig,
  PublicVerificationResponse,
  SchoolAdminPrivate,
  SchoolPublic,
  SchoolStats,
  SchoolStatus,
  SchoolWithAdmin,
  SklMode,
  StudentRecord,
  SyncAuditLog,
  TimezoneCode,
} from '../types/portal';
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
} from '../utils/portalLogic';

const LOCAL_STORE_KEY = 'portal_kelulusan_netlify_store_v1';

interface LocalStoredSchool {
  publicData: SchoolPublic;
  privateAdmin: SchoolAdminPrivate;
  passwordHash: string | null;
}

interface LocalStoreSnapshot {
  superAdminHash: string | null;
  schools: LocalStoredSchool[];
  studentsBySchool: Record<string, StudentRecord[]>;
  syncLogs: SyncAuditLog[];
  globalConfig: PlatformGlobalConfig;
}

function defaultSnapshot(): LocalStoreSnapshot {
  return {
    superAdminHash: null,
    schools: [],
    studentsBySchool: {},
    syncLogs: [],
    globalConfig: {
      defaultAppsScriptUrl: '',
      templateSpreadsheetUrl: 'https://docs.google.com/spreadsheets/',
      announcementYear: '2025/2026',
      maintenanceMode: false,
      appLogoUrl: '',
      themeId: 'executive-navy',
      fontId: 'editorial',
      animationId: 'aurora-mesh',
      updatedAt: new Date().toISOString(),
    },
  };
}

function readStore(): LocalStoreSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_STORE_KEY);
    if (!raw) return defaultSnapshot();
    const parsed = JSON.parse(raw) as Partial<LocalStoreSnapshot>;
    return {
      superAdminHash: typeof parsed.superAdminHash === 'string' ? parsed.superAdminHash : null,
      schools: Array.isArray(parsed.schools) ? parsed.schools : [],
      studentsBySchool:
        parsed.studentsBySchool && typeof parsed.studentsBySchool === 'object'
          ? parsed.studentsBySchool
          : {},
      syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
      globalConfig: { ...defaultSnapshot().globalConfig, ...(parsed.globalConfig || {}) },
    };
  } catch {
    return defaultSnapshot();
  }
}

function saveStore(store: LocalStoreSnapshot): void {
  try {
    localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage quota exceeded on client browser
  }
}

function randomHex(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashSecretBrowser(secret: string): Promise<string> {
  const salt = randomHex(12);
  const data = new TextEncoder().encode(`${salt}:${secret}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hashHex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${salt}:${hashHex}`;
}

async function verifySecretBrowser(secret: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const data = new TextEncoder().encode(`${salt}:${secret}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const actualHex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return actualHex === expectedHex;
}

function createLocalToken(payload: { role: 'super_admin' | 'school_admin'; schoolId?: string; email?: string }): string {
  const body = btoa(
    JSON.stringify({
      ...payload,
      exp: Date.now() + 8 * 60 * 60 * 1000,
    }),
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${body}.local`;
}

function parseLocalToken(
  token?: string | null,
): { role: 'super_admin' | 'school_admin'; schoolId?: string; email?: string; exp?: number } | null {
  if (!token) return null;
  const part = token.split('.')[0];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, '+').replace(/_/g, '/');
    const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
    const parsed = JSON.parse(atob(padded + pad)) as {
      role?: 'super_admin' | 'school_admin';
      schoolId?: string;
      email?: string;
      exp?: number;
    };
    if (!parsed.role || (parsed.exp && parsed.exp < Date.now())) return null;
    return { role: parsed.role, schoolId: parsed.schoolId, email: parsed.email, exp: parsed.exp };
  } catch {
    return null;
  }
}

function serializeLocalSchool(store: LocalStoreSnapshot, rec: LocalStoredSchool): SchoolWithAdmin {
  const students = store.studentsBySchool[rec.publicData.schoolId] || [];
  return {
    ...rec.publicData,
    admin: {
      ...rec.privateAdmin,
      hasPassword: Boolean(rec.passwordHash),
    },
    stats: computeSchoolStats(students),
  };
}

function futureLocalIso(daysAhead = 7): string {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T10:00:00`;
}

export async function handleLocalFallbackRequest<T>(
  url: string,
  options: RequestInit = {},
  bearerToken?: string | null,
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? (JSON.parse(String(options.body)) as Record<string, unknown>) : {};
  const parsedUrl = new URL(url, window.location.origin);
  const pathname = parsedUrl.pathname;
  const store = readStore();

  // --- PUBLIC ---
  if (pathname === '/api/public/config' && method === 'GET') {
    return {
      ok: true,
      appLogoUrl: store.globalConfig.appLogoUrl || '',
      announcementYear: store.globalConfig.announcementYear,
      maintenanceMode: store.globalConfig.maintenanceMode,
      themeId: store.globalConfig.themeId || 'executive-navy',
      fontId: store.globalConfig.fontId || 'editorial',
      animationId: store.globalConfig.animationId || 'aurora-mesh',
      updatedAt: store.globalConfig.updatedAt,
    } as T;
  }

  if (pathname === '/api/appearance' && method === 'PUT') {
    const authSession = parseLocalToken(bearerToken);
    if (!authSession || (authSession.role !== 'super_admin' && authSession.role !== 'school_admin')) {
      throw new Error('Sesi admin diperlukan untuk menyimpan tampilan.');
    }
    store.globalConfig = {
      ...store.globalConfig,
      themeId: (typeof body.themeId === 'string' && body.themeId.trim() ? body.themeId.trim() : store.globalConfig.themeId || 'executive-navy') as AppThemeId,
      fontId: (typeof body.fontId === 'string' && body.fontId.trim() ? body.fontId.trim() : store.globalConfig.fontId || 'editorial') as AppFontId,
      animationId: (typeof body.animationId === 'string' && body.animationId.trim() ? body.animationId.trim() : store.globalConfig.animationId || 'aurora-mesh') as BgAnimationId,
      updatedAt: new Date().toISOString(),
    };
    saveStore(store);
    return { ok: true, globalConfig: store.globalConfig } as T;
  }

  if (pathname === '/api/public/schools' && method === 'GET') {
    const slug = (parsedUrl.searchParams.get('slug') || '').trim().toLowerCase();
    if (slug) {
      const found = store.schools.find((s) => s.publicData.slug.toLowerCase() === slug);
      if (!found) throw new Error('Halaman pengumuman sekolah tidak ditemukan.');
      return { ok: true, school: found.publicData } as T;
    }
    return {
      ok: true,
      announcementYear: store.globalConfig.announcementYear,
      schools: store.schools.filter((s) => s.publicData.status === 'Approved').map((s) => s.publicData),
    } as T;
  }

  if (pathname === '/api/sync' && method === 'GET') {
    const sinceRaw = (parsedUrl.searchParams.get('since') || '').trim();
    const slug = (parsedUrl.searchParams.get('slug') || '').trim().toLowerCase();
    const sinceMs = sinceRaw ? Date.parse(sinceRaw) : NaN;
    const hasSince = !Number.isNaN(sinceMs);
    const schools = store.schools
      .map((s) => s.publicData)
      .filter((s) => (slug ? s.slug.toLowerCase() === slug : s.status === 'Approved'))
      .filter((s) => {
        if (!hasSince) return true;
        const ms = Date.parse(s.updatedAt || '');
        return Number.isNaN(ms) || ms > sinceMs;
      });
    return {
      ok: true,
      serverTime: new Date().toISOString(),
      since: hasSince ? sinceRaw : null,
      schools,
      globalConfig: {
        appLogoUrl: store.globalConfig.appLogoUrl || '',
        announcementYear: store.globalConfig.announcementYear,
        maintenanceMode: store.globalConfig.maintenanceMode,
        themeId: store.globalConfig.themeId || 'executive-navy',
        fontId: store.globalConfig.fontId || 'editorial',
        animationId: store.globalConfig.animationId || 'aurora-mesh',
        updatedAt: store.globalConfig.updatedAt,
      },
    } as T;
  }

  if (pathname === '/api/public/verify-student' && method === 'POST') {
    const schoolId = String(body.schoolId || '').trim();
    const rec = store.schools.find((s) => s.publicData.schoolId === schoolId);
    if (!rec) {
      return { ok: false, reason: 'not_found', message: 'Sekolah tidak ditemukan.' } as PublicVerificationResponse as T;
    }
    const students = store.studentsBySchool[schoolId] || [];
    const result = verifyStudentCredentials(rec.publicData, students, {
      identifier: String(body.identifier || ''),
      birthDate: typeof body.birthDate === 'string' ? body.birthDate : undefined,
      examToken: typeof body.examToken === 'string' ? body.examToken : undefined,
    });
    if (!result.ok) {
      const messages: Record<string, string> = {
        pending: 'Sekolah ini masih menunggu verifikasi Super Admin.',
        suspended: 'Portal pengumuman sekolah sedang ditangguhkan.',
        locked: 'Pengumuman kelulusan masih dikunci oleh Admin Sekolah.',
        countdown: 'Pengumuman kelulusan belum dibuka. Mohon tunggu hingga jadwal rilis tiba.',
        invalid_credentials: 'Data tidak cocok. Periksa kembali NISN/NIS serta Tanggal Lahir atau Token Ujian Anda.',
      };
      return {
        ok: false,
        reason: result.reason,
        message: messages[result.reason] || 'Verifikasi gagal.',
        releaseState: result.releaseState,
        school: rec.publicData,
      } as PublicVerificationResponse as T;
    }
    return {
      ok: true,
      reason: 'open',
      releaseState: result.releaseState,
      school: rec.publicData,
      student: result.student,
    } as PublicVerificationResponse as T;
  }

  if (pathname === '/api/public/register-school' && method === 'POST') {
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
      throw new Error('Lengkapi Nama Resmi Sekolah, NPSN (8–12 digit), Kota, dan Provinsi.');
    }
    if (adminName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminPassword.length < 8) {
      throw new Error('Nama, Email valid, dan Kata Sandi Admin (min. 8 karakter) wajib diisi.');
    }
    if (logoUrl && !validateSafeImageUrl(logoUrl)) {
      throw new Error('Format logo sekolah tidak valid.');
    }
    if (regionalLogoUrl && !validateSafeImageUrl(regionalLogoUrl)) {
      throw new Error('Format logo Provinsi/Kabupaten tidak valid.');
    }
    if (store.schools.some((s) => s.publicData.npsn === npsn)) {
      throw new Error(`Sekolah dengan NPSN ${npsn} sudah terdaftar.`);
    }
    if (store.schools.some((s) => s.privateAdmin.adminEmail.toLowerCase() === adminEmail)) {
      throw new Error(`Email admin ${adminEmail} sudah digunakan.`);
    }

    const baseSlug = slugifySchoolName(name) || `sekolah-${npsn}`;
    let slug = baseSlug;
    let suffix = 1;
    while (store.schools.some((s) => s.publicData.slug === slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }

    const schoolId = `sch-${npsn}-${randomHex(3)}`;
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
      spreadsheetId: '',
      appsScriptUrl: '',
      updatedAt: nowIso,
    };

    store.schools.push({
      publicData,
      privateAdmin,
      passwordHash: await hashSecretBrowser(adminPassword),
    });
    store.studentsBySchool[schoolId] = [];
    saveStore(store);

    return {
      ok: true,
      school: publicData,
      message:
        'Pendaftaran sekolah berhasil dikirim dengan status Menunggu Verifikasi (Pending). Setelah disetujui Super Admin, Anda dapat mengatur jadwal rilis pada Panel Admin Sekolah.',
    } as T;
  }

  // --- SUPER ADMIN AUTH ---
  if (pathname === '/api/auth/super-admin/status' && method === 'GET') {
    return {
      ok: true,
      envConfigured: false,
      requiresInitialClaim: !store.superAdminHash,
    } as T;
  }

  if (pathname === '/api/auth/super-admin/claim' && method === 'POST') {
    if (store.superAdminHash) throw new Error('Kata sandi Super Admin sudah ditetapkan.');
    const passcode = String(body.passcode || '');
    if (passcode.length < 8) throw new Error('Kata sandi Super Admin minimal 8 karakter.');
    store.superAdminHash = await hashSecretBrowser(passcode);
    saveStore(store);
    return {
      ok: true,
      token: createLocalToken({ role: 'super_admin' }),
      message: 'Kata sandi Super Admin berhasil diaktifkan.',
    } as T;
  }

  if (pathname === '/api/auth/super-admin/login' && method === 'POST') {
    if (!store.superAdminHash) throw new Error('Super Admin belum diaktivasi.');
    const ok = await verifySecretBrowser(String(body.passcode || ''), store.superAdminHash);
    if (!ok) throw new Error('Kata sandi Super Admin tidak valid.');
    return { ok: true, token: createLocalToken({ role: 'super_admin' }) } as T;
  }

  // --- SCHOOL ADMIN AUTH ---
  if (pathname === '/api/auth/school-admin/login' && method === 'POST') {
    const emailOrNpsn = String(body.emailOrNpsn || '').trim().toLowerCase();
    const password = String(body.password || '');
    const matched = store.schools.find(
      (s) =>
        s.privateAdmin.adminEmail.toLowerCase() === emailOrNpsn ||
        s.publicData.npsn.toLowerCase() === emailOrNpsn,
    );
    if (!matched || !matched.passwordHash || !(await verifySecretBrowser(password, matched.passwordHash))) {
      throw new Error('Kredensial Admin Sekolah tidak valid.');
    }
    if (matched.publicData.status === 'Pending') {
      throw new Error('Pendaftaran sekolah Anda masih berstatus Menunggu Verifikasi (Pending).');
    }
    if (matched.publicData.status === 'Suspended') {
      throw new Error('Akses sekolah Anda sedang Ditangguhkan (Suspended).');
    }
    return {
      ok: true,
      token: createLocalToken({
        role: 'school_admin',
        schoolId: matched.publicData.schoolId,
        email: matched.privateAdmin.adminEmail,
      }),
      school: serializeLocalSchool(store, matched),
    } as T;
  }

  if (pathname === '/api/auth/school-admin/reset-password' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const npsn = String(body.npsn || '').trim();
    const newPassword = String(body.newPassword || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9]{8,12}$/.test(npsn)) {
      throw new Error('Masukkan Email resmi sekolah dan NPSN (8–12 digit) yang valid.');
    }
    if (newPassword.length < 8) {
      throw new Error('Kata sandi baru minimal 8 karakter.');
    }
    const matched = store.schools.find(
      (s) =>
        s.privateAdmin.adminEmail.toLowerCase() === email &&
        s.publicData.npsn.trim() === npsn,
    );
    if (!matched) {
      throw new Error('Kombinasi Email dan NPSN tidak cocok dengan data sekolah terdaftar.');
    }
    matched.passwordHash = await hashSecretBrowser(newPassword);
    matched.privateAdmin.updatedAt = new Date().toISOString();
    saveStore(store);
    return {
      ok: true,
      message: `Kata sandi Admin Sekolah untuk ${matched.publicData.name} berhasil diperbarui. Silakan masuk dengan kata sandi baru.`,
    } as T;
  }

  // --- SCHOOL ADMIN SCOPED ---
  const session = parseLocalToken(bearerToken);

  if (pathname.startsWith('/api/school-admin/')) {
    if (!session || session.role !== 'school_admin' || !session.schoolId) {
      throw new Error('Sesi Admin Sekolah tidak valid.');
    }
    const rec = store.schools.find((s) => s.publicData.schoolId === session.schoolId);
    if (!rec) throw new Error('Sekolah tidak ditemukan.');
    const schoolId = rec.publicData.schoolId;

    if (pathname === '/api/school-admin/dashboard' && method === 'GET') {
      const students = store.studentsBySchool[schoolId] || [];
      return {
        ok: true,
        school: serializeLocalSchool(store, rec),
        students,
        stats: computeSchoolStats(students),
        syncLogs: store.syncLogs.filter((l) => l.schoolId === schoolId).slice(0, 30),
      } as T;
    }

    if (pathname === '/api/school-admin/students' && method === 'POST') {
      const students = store.studentsBySchool[schoolId] || [];
      const nisn = String(body.nisn || '').trim();
      const name = String(body.name || '').trim();
      const className = String(body.className || '').trim();
      const birthDate = String(body.birthDate || '').trim();
      if (!/^[a-zA-Z0-9-]{4,20}$/.test(nisn) || name.length < 2 || !className || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
        throw new Error('NISN, Nama, Kelas, dan Tanggal Lahir wajib diisi.');
      }
      if (students.some((s) => s.nisn.toLowerCase() === nisn.toLowerCase())) {
        throw new Error(`Siswa dengan NISN ${nisn} sudah terdaftar.`);
      }
      const created: StudentRecord = {
        schoolId,
        studentId: `st-${schoolId}-${randomHex(4)}`,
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
            : Number(body.averageScore),
        sklNumber: String(body.sklNumber || '').trim().slice(0, 80),
        notes: String(body.notes || '').trim().slice(0, 400),
        photoUrl: String(body.photoUrl || '').trim().slice(0, 260_000),
        sklDriveFileId: String(body.sklDriveFileId || '').trim().slice(0, 120),
        sklDriveUrl: validateSafeDocumentUrl(String(body.sklDriveUrl || '').trim())
          ? String(body.sklDriveUrl || '').trim().slice(0, 500)
          : '',
        updatedAt: new Date().toISOString(),
      };
      students.push(created);
      store.studentsBySchool[schoolId] = students;
      store.syncLogs.unshift({
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'auto_sync',
        recordCount: students.length,
        status: 'success',
        message: `Auto-sync: Siswa baru ${created.name} tersimpan.`,
        createdAt: new Date().toISOString(),
      });
      saveStore(store);
      return { ok: true, student: created, stats: computeSchoolStats(students) } as T;
    }

    const studentMatch = /^\/api\/school-admin\/students\/([^/]+)$/.exec(pathname);
    if (studentMatch && method === 'PUT') {
      const studentId = decodeURIComponent(studentMatch[1]);
      const students = store.studentsBySchool[schoolId] || [];
      const idx = students.findIndex((s) => s.studentId === studentId);
      if (idx === -1) throw new Error('Data siswa tidak ditemukan.');
      const existing = students[idx];
      const nextSklDriveUrl =
        body.sklDriveUrl !== undefined ? String(body.sklDriveUrl || '').trim() : existing.sklDriveUrl || '';
      if (nextSklDriveUrl && !validateSafeDocumentUrl(nextSklDriveUrl)) {
        throw new Error('Tautan SKL Google Drive tidak valid.');
      }
      const updated: StudentRecord = {
        ...existing,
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
              ? Number(body.averageScore)
              : existing.averageScore,
        sklNumber: String(body.sklNumber ?? existing.sklNumber).trim().slice(0, 80),
        notes: String(body.notes ?? existing.notes).trim().slice(0, 400),
        photoUrl:
          body.photoUrl !== undefined ? String(body.photoUrl || '').trim().slice(0, 260_000) : existing.photoUrl || '',
        sklDriveFileId:
          body.sklDriveFileId !== undefined
            ? String(body.sklDriveFileId || '').trim().slice(0, 120)
            : existing.sklDriveFileId || '',
        sklDriveUrl: nextSklDriveUrl.slice(0, 500),
        updatedAt: new Date().toISOString(),
      };
      students[idx] = updated;
      store.studentsBySchool[schoolId] = students;
      saveStore(store);
      return { ok: true, student: updated, stats: computeSchoolStats(students) } as T;
    }

    if (studentMatch && method === 'DELETE') {
      const studentId = decodeURIComponent(studentMatch[1]);
      const students = store.studentsBySchool[schoolId] || [];
      const next = students.filter((s) => s.studentId !== studentId);
      store.studentsBySchool[schoolId] = next;
      saveStore(store);
      return { ok: true, stats: computeSchoolStats(next) } as T;
    }

    if (pathname === '/api/school-admin/students/import' && method === 'POST') {
      const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
      const parsed = parseStudentRowsFromRawObjects(rawRows, schoolId);
      if (parsed.valid.length === 0) throw new Error('Seluruh baris gagal validasi.');
      const current = body.replaceAll ? [] : [...(store.studentsBySchool[schoolId] || [])];
      for (const incoming of parsed.valid) {
        const i = current.findIndex((s) => s.nisn.toLowerCase() === incoming.nisn.toLowerCase());
        if (i >= 0) current[i] = { ...incoming, studentId: current[i].studentId };
        else current.push(incoming);
      }
      store.studentsBySchool[schoolId] = current;
      const log: SyncAuditLog = {
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'import_file',
        recordCount: parsed.valid.length,
        status: 'success',
        message: `Impor & auto-sync berhasil (${parsed.valid.length} siswa).`,
        createdAt: new Date().toISOString(),
      };
      store.syncLogs.unshift(log);
      saveStore(store);
      return {
        ok: true,
        importedCount: parsed.valid.length,
        errors: parsed.errors,
        students: current,
        stats: computeSchoolStats(current),
        log,
      } as T;
    }

    if (pathname === '/api/school-admin/settings' && method === 'PUT') {
      const p = rec.publicData;
      if (typeof body.name === 'string' && body.name.trim().length >= 3) p.name = body.name.trim();
      if (typeof body.address === 'string') p.address = body.address.trim();
      if (typeof body.city === 'string' && body.city.trim().length >= 2) p.city = body.city.trim();
      if (typeof body.province === 'string' && body.province.trim().length >= 2) p.province = body.province.trim();
      if (typeof body.principalName === 'string') p.principalName = body.principalName.trim();
      if (typeof body.principalNip === 'string') p.principalNip = body.principalNip.trim();
      if (typeof body.principalSignatureUrl === 'string') p.principalSignatureUrl = body.principalSignatureUrl.trim();
      if (typeof body.schoolStampUrl === 'string') p.schoolStampUrl = body.schoolStampUrl.trim();
      if (typeof body.logoUrl === 'string') p.logoUrl = body.logoUrl.trim();
      if (typeof body.regionalLogoUrl === 'string') p.regionalLogoUrl = body.regionalLogoUrl.trim();
      if (['WIB', 'WITA', 'WIT'].includes(String(body.timezone))) p.timezone = body.timezone as TimezoneCode;
      if (typeof body.releaseAt === 'string' && body.releaseAt.trim().length >= 10) p.releaseAt = body.releaseAt.trim();
      if (typeof body.isReleaseLocked === 'boolean') p.isReleaseLocked = body.isReleaseLocked;
      if (body.unlockNow === true) {
        p.isReleaseLocked = false;
        const releaseMs = parseReleaseDateMs(p.releaseAt, p.timezone);
        if (Number.isNaN(releaseMs) || releaseMs > Date.now()) {
          p.releaseAt = getCurrentSchoolLocalIso(p.timezone);
        }
      }
      if (['dob', 'token', 'both'].includes(String(body.loginMethod))) p.loginMethod = body.loginMethod as LoginMethod;
      if (typeof body.letterHeaderTitle === 'string') p.letterHeaderTitle = body.letterHeaderTitle.trim();
      if (typeof body.letterHeaderSubtitle === 'string') p.letterHeaderSubtitle = body.letterHeaderSubtitle.trim();
      if (typeof body.letterNumberPrefix === 'string') p.letterNumberPrefix = body.letterNumberPrefix.trim();
      if (typeof body.letterCity === 'string') p.letterCity = body.letterCity.trim();
      if (typeof body.signerTitle === 'string') p.signerTitle = body.signerTitle.trim();
      if (typeof body.passMessage === 'string') p.passMessage = body.passMessage.trim();
      if (typeof body.failMessage === 'string') p.failMessage = body.failMessage.trim();
      if (typeof body.pendingMessage === 'string') p.pendingMessage = body.pendingMessage.trim();
      if (typeof body.drivePhotoFolderUrl === 'string') p.drivePhotoFolderUrl = body.drivePhotoFolderUrl.trim();
      if (body.sklMode === 'auto' || body.sklMode === 'drive') p.sklMode = body.sklMode as SklMode;
      if (typeof body.sklDriveFolderUrl === 'string') p.sklDriveFolderUrl = body.sklDriveFolderUrl.trim();
      if (body.sklConfig && typeof body.sklConfig === 'object') {
        p.sklConfig = normalizeSklConfig(body.sklConfig, p);
      }
      p.updatedAt = new Date().toISOString();
      saveStore(store);
      return { ok: true, school: serializeLocalSchool(store, rec) } as T;
    }

    if (pathname === '/api/school-admin/students/sync-drive-photos' && method === 'POST') {
      const folderUrl = String(body.folderUrl || '').trim();
      if (folderUrl) {
        const folderId = extractGoogleDriveFolderId(folderUrl);
        if (!folderId) {
          throw new Error('Tautan folder Google Drive tidak valid.');
        }
        rec.publicData.drivePhotoFolderUrl = folderUrl.slice(0, 400);
      }
      const entries = Array.isArray(body.entries)
        ? (body.entries as { fileId?: unknown; fileName?: unknown }[])
            .map((e) => ({
              fileId: String(e?.fileId || '').trim(),
              fileName: String(e?.fileName || '').trim(),
            }))
            .filter((e) => /^[a-zA-Z0-9_-]{10,120}$/.test(e.fileId) && e.fileName.length > 0)
        : [];
      const students = store.studentsBySchool[schoolId] || [];
      const { updatedStudents, matchedCount, unmatchedFiles } = matchDrivePhotosToStudents(
        students,
        entries,
        false,
      );
      store.studentsBySchool[schoolId] = updatedStudents;
      rec.publicData.updatedAt = new Date().toISOString();
      const log: SyncAuditLog = {
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'auto_sync',
        recordCount: matchedCount,
        status: 'success',
        message: `Sinkronisasi Foto Drive (NISN): ${matchedCount} siswa cocok.`,
        createdAt: new Date().toISOString(),
      };
      store.syncLogs.unshift(log);
      saveStore(store);
      return {
        ok: true,
        fetchedFromFolder: false,
        totalDriveFiles: entries.length,
        matchedCount,
        unmatchedFiles,
        students: updatedStudents,
        stats: computeSchoolStats(updatedStudents),
        school: serializeLocalSchool(store, rec),
        log,
        message:
          matchedCount > 0
            ? `Berhasil mencocokkan ${matchedCount} foto siswa berdasarkan NISN.`
            : 'Tautan folder Google Drive tersimpan. Masuk dengan Google Workspace atau tempelkan daftar link file Drive pada kolom pemetaan cepat untuk mencocokkan foto otomatis.',
      } as T;
    }

    if (pathname === '/api/school-admin/students/sync-drive-skls' && method === 'POST') {
      const folderUrl = String(body.folderUrl || '').trim();
      if (folderUrl) {
        const folderId = extractGoogleDriveFolderId(folderUrl);
        if (!folderId) {
          throw new Error('Tautan folder Google Drive SKL tidak valid.');
        }
        rec.publicData.sklDriveFolderUrl = folderUrl.slice(0, 400);
      }
      const entries = Array.isArray(body.entries)
        ? (body.entries as { fileId?: unknown; fileName?: unknown }[])
            .map((e) => ({
              fileId: String(e?.fileId || '').trim(),
              fileName: String(e?.fileName || '').trim(),
            }))
            .filter((e) => /^[a-zA-Z0-9_-]{10,120}$/.test(e.fileId) && e.fileName.length > 0)
        : [];
      const students = store.studentsBySchool[schoolId] || [];
      const { updatedStudents, matchedCount, unmatchedFiles } = matchDriveSklsToStudents(
        students,
        entries,
        false,
      );
      store.studentsBySchool[schoolId] = updatedStudents;
      rec.publicData.sklMode = 'drive';
      rec.publicData.updatedAt = new Date().toISOString();
      const log: SyncAuditLog = {
        logId: `log-${Date.now()}`,
        schoolId,
        schoolName: rec.publicData.name,
        actorUid: rec.publicData.ownerUid,
        direction: 'auto_sync',
        recordCount: matchedCount,
        status: 'success',
        message: `Sinkronisasi SKL PDF Drive (NISN): ${matchedCount} siswa cocok.`,
        createdAt: new Date().toISOString(),
      };
      store.syncLogs.unshift(log);
      saveStore(store);
      return {
        ok: true,
        fetchedFromFolder: false,
        totalDriveFiles: entries.length,
        matchedCount,
        unmatchedFiles,
        students: updatedStudents,
        stats: computeSchoolStats(updatedStudents),
        school: serializeLocalSchool(store, rec),
        log,
        message:
          matchedCount > 0
            ? `Berhasil mencocokkan ${matchedCount} berkas SKL PDF berdasarkan NISN.`
            : 'Tautan folder SKL Google Drive tersimpan. Masuk dengan Google Workspace atau tempelkan daftar link file PDF pada pemetaan cepat.',
      } as T;
    }
  }

  // --- SUPER ADMIN SCOPED ---
  if (pathname.startsWith('/api/super-admin/')) {
    if (!session || session.role !== 'super_admin') {
      throw new Error('Akses Super Admin diperlukan.');
    }

    if (pathname === '/api/super-admin/overview' && method === 'GET') {
      const schools = store.schools.map((s) => serializeLocalSchool(store, s));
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
      return {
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
        globalConfig: store.globalConfig,
        syncLogs: store.syncLogs.slice(0, 60),
      } as T;
    }

    const statusMatch = /^\/api\/super-admin\/schools\/([^/]+)\/status$/.exec(pathname);
    if (statusMatch && method === 'PATCH') {
      const schoolId = decodeURIComponent(statusMatch[1]);
      const rec = store.schools.find((s) => s.publicData.schoolId === schoolId);
      if (!rec) throw new Error('Sekolah tidak ditemukan.');
      rec.publicData.status = body.status as SchoolStatus;
      rec.publicData.updatedAt = new Date().toISOString();
      saveStore(store);
      return { ok: true, school: serializeLocalSchool(store, rec) } as T;
    }

    const pwMatch = /^\/api\/super-admin\/schools\/([^/]+)\/set-password$/.exec(pathname);
    if (pwMatch && method === 'POST') {
      const schoolId = decodeURIComponent(pwMatch[1]);
      const rec = store.schools.find((s) => s.publicData.schoolId === schoolId);
      if (!rec) throw new Error('Sekolah tidak ditemukan.');
      const password = String(body.password || '');
      if (password.length < 8) throw new Error('Kata sandi minimal 8 karakter.');
      rec.passwordHash = await hashSecretBrowser(password);
      rec.privateAdmin.updatedAt = new Date().toISOString();
      saveStore(store);
      return {
        ok: true,
        message: `Kata sandi Admin Sekolah untuk ${rec.publicData.name} diperbarui.`,
        school: serializeLocalSchool(store, rec),
      } as T;
    }

    const schoolCrudMatch = /^\/api\/super-admin\/schools\/([^/]+)$/.exec(pathname);
    if (schoolCrudMatch && method === 'PUT') {
      const schoolId = decodeURIComponent(schoolCrudMatch[1]);
      const rec = store.schools.find((s) => s.publicData.schoolId === schoolId);
      if (!rec) throw new Error('Sekolah tidak ditemukan.');
      rec.publicData.name = String(body.name ?? rec.publicData.name).trim();
      rec.publicData.jenjang = (String(body.jenjang ?? rec.publicData.jenjang).trim() || 'SMA/MA') as Jenjang;
      rec.publicData.npsn = String(body.npsn ?? rec.publicData.npsn).trim();
      rec.publicData.address = String(body.address ?? rec.publicData.address).trim();
      rec.publicData.city = String(body.city ?? rec.publicData.city).trim();
      rec.publicData.province = String(body.province ?? rec.publicData.province).trim();
      rec.publicData.principalName = String(body.principalName ?? rec.publicData.principalName).trim();
      rec.publicData.principalNip = String(body.principalNip ?? rec.publicData.principalNip).trim();
      if (['Pending', 'Approved', 'Suspended'].includes(String(body.status))) {
        rec.publicData.status = body.status as SchoolStatus;
      }
      if (['WIB', 'WITA', 'WIT'].includes(String(body.timezone))) {
        rec.publicData.timezone = body.timezone as TimezoneCode;
      }
      rec.privateAdmin.adminName = String(body.adminName ?? rec.privateAdmin.adminName).trim();
      rec.privateAdmin.adminEmail = String(body.adminEmail ?? rec.privateAdmin.adminEmail).trim().toLowerCase();
      rec.privateAdmin.adminWhatsapp = String(body.adminWhatsapp ?? rec.privateAdmin.adminWhatsapp).trim();
      const nextPassword = typeof body.newPassword === 'string' && body.newPassword.length > 0
        ? body.newPassword
        : typeof body.adminPassword === 'string' && body.adminPassword.length > 0
          ? body.adminPassword
          : '';
      if (nextPassword.length >= 8) {
        rec.passwordHash = await hashSecretBrowser(nextPassword);
      }
      rec.publicData.updatedAt = new Date().toISOString();
      saveStore(store);
      return {
        ok: true,
        message: `Akun sekolah ${rec.publicData.name} berhasil diperbarui.`,
        school: serializeLocalSchool(store, rec),
      } as T;
    }

    if (schoolCrudMatch && method === 'DELETE') {
      const schoolId = decodeURIComponent(schoolCrudMatch[1]);
      const rec = store.schools.find((s) => s.publicData.schoolId === schoolId);
      if (!rec) throw new Error('Sekolah tidak ditemukan.');
      const name = rec.publicData.name;
      store.schools = store.schools.filter((s) => s.publicData.schoolId !== schoolId);
      delete store.studentsBySchool[schoolId];
      store.syncLogs = store.syncLogs.filter((l) => l.schoolId !== schoolId);
      saveStore(store);
      return {
        ok: true,
        message: `Akun sekolah ${name} beserta seluruh data siswanya telah dihapus.`,
      } as T;
    }

    if (pathname === '/api/super-admin/global-config' && method === 'PUT') {
      const appLogoUrl =
        body.appLogoUrl !== undefined
          ? String(body.appLogoUrl || '').trim()
          : store.globalConfig.appLogoUrl || '';
      if (appLogoUrl && !validateSafeImageUrl(appLogoUrl)) {
        throw new Error('Logo aplikasi tidak valid.');
      }
      store.globalConfig = {
        ...store.globalConfig,
        defaultAppsScriptUrl: String(body.defaultAppsScriptUrl ?? store.globalConfig.defaultAppsScriptUrl).trim(),
        templateSpreadsheetUrl: String(body.templateSpreadsheetUrl ?? store.globalConfig.templateSpreadsheetUrl).trim(),
        announcementYear: String(body.announcementYear ?? store.globalConfig.announcementYear).trim() || '2025/2026',
        maintenanceMode: Boolean(body.maintenanceMode),
        appLogoUrl: appLogoUrl.slice(0, 260_000),
        themeId: (typeof body.themeId === 'string' && body.themeId.trim() ? body.themeId.trim() : store.globalConfig.themeId || 'executive-navy') as AppThemeId,
        fontId: (typeof body.fontId === 'string' && body.fontId.trim() ? body.fontId.trim() : store.globalConfig.fontId || 'editorial') as AppFontId,
        animationId: (typeof body.animationId === 'string' && body.animationId.trim() ? body.animationId.trim() : store.globalConfig.animationId || 'aurora-mesh') as BgAnimationId,
        updatedAt: new Date().toISOString(),
      };
      saveStore(store);
      return { ok: true, globalConfig: store.globalConfig } as T;
    }

    if (pathname === '/api/super-admin/test-apps-script' && method === 'POST') {
      const targetUrl = String(body.appsScriptUrl || store.globalConfig.defaultAppsScriptUrl || '').trim();
      const check = validateAppsScriptUrl(targetUrl);
      if (!check.valid) {
        throw new Error(check.reason || 'URL Web App Google Apps Script tidak valid.');
      }

      const healthUrl = new URL(targetUrl);
      healthUrl.searchParams.set('action', 'health');
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const resp = await fetch(healthUrl.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`Endpoint Apps Script merespons HTTP ${resp.status}. Pastikan akses Deploy disetel ke "Anyone".`);
        }
        const rawText = await resp.text();
        let remoteResponse: unknown = { status: 'ok', raw: rawText.slice(0, 300) };
        try {
          remoteResponse = JSON.parse(rawText);
        } catch {
          if (rawText.toLowerCase().includes('accounts.google.com') || rawText.toLowerCase().includes('servicelogin')) {
            throw new Error('Apps Script meminta login Google. Ubah pengaturan Deploy menjadi "Who has access: Anyone".');
          }
        }
        return { ok: true, remoteResponse } as T;
      } catch (err) {
        if (err instanceof TypeError) {
          // CORS-restricted direct browser request: verify reachability via no-cors probe
          try {
            await fetch(healthUrl.toString(), { method: 'GET', mode: 'no-cors', redirect: 'follow' });
            return {
              ok: true,
              remoteResponse: {
                ok: true,
                mode: 'direct-probe',
                note: 'Endpoint Apps Script dapat dijangkau langsung dari browser.',
              },
            } as T;
          } catch {
            throw new Error('Gagal menjangkau endpoint Google Apps Script. Periksa URL Web App dan koneksi internet Anda.');
          }
        }
        throw err instanceof Error ? err : new Error('Pengujian koneksi Apps Script gagal.');
      } finally {
        window.clearTimeout(timeoutId);
      }
    }
  }

  throw new Error('Endpoint tidak ditemukan.');
}
