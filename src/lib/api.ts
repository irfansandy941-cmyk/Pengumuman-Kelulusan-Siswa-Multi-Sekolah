import type {
  AppFontId,
  AppThemeId,
  BgAnimationId,
  DeltaSyncResponse,
  PlatformGlobalConfig,
  PublicVerificationResponse,
  SchoolPublic,
  SchoolStats,
  SchoolStatus,
  SchoolWithAdmin,
  StudentRecord,
  SyncAuditLog,
} from '../types/portal';
import { emitSyncSignal } from './firebase';
import {
  mirrorSchoolToCloud,
  savePortalPublicConfigToCloud,
} from './firestoreSync';
import { handleLocalFallbackRequest } from './localPortalBackend';

let forceStaticFallback = false;

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  bearerToken?: string | null,
  bypassStaticCache = false,
): Promise<T> {
  if (forceStaticFallback && !bypassStaticCache) {
    return handleLocalFallbackRequest<T>(url, options, bearerToken);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  let resp: Response;
  try {
    resp = await fetch(url, { ...options, headers });
  } catch {
    if (!bypassStaticCache) forceStaticFallback = true;
    return handleLocalFallbackRequest<T>(url, options, bearerToken);
  }

  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!bypassStaticCache) forceStaticFallback = true;
    return handleLocalFallbackRequest<T>(url, options, bearerToken);
  }

  const data = (await resp.json().catch(() => ({}))) as T & {
    ok?: boolean;
    error?: string;
    message?: string;
    fallback?: boolean;
  };

  if (resp.status === 503 && data && typeof data === 'object' && data.fallback === true) {
    if (!bypassStaticCache) forceStaticFallback = true;
    return handleLocalFallbackRequest<T>(url, options, bearerToken);
  }

  if (!resp.ok && data && typeof data === 'object' && !('reason' in data)) {
    throw new Error(data.error || data.message || `Permintaan gagal (HTTP ${resp.status})`);
  }
  return data;
}

async function mutateAndSignal<T>(
  url: string,
  options: RequestInit,
  bearerToken?: string | null,
): Promise<T> {
  const result = await requestJson<T>(url, options, bearerToken);
  void emitSyncSignal();
  return result;
}

export const portalApi = {
  // Public & Delta Sync
  getPublicConfig: () =>
    requestJson<{
      ok: boolean;
      appLogoUrl: string;
      announcementYear: string;
      maintenanceMode: boolean;
      themeId?: AppThemeId;
      fontId?: AppFontId;
      animationId?: BgAnimationId;
      updatedAt?: string;
    }>('/api/public/config'),

  updateAppearance: async (
    token: string,
    appearance: { themeId: AppThemeId; fontId: AppFontId; animationId: BgAnimationId },
  ) => {
    const res = await mutateAndSignal<{ ok: boolean; globalConfig: PlatformGlobalConfig }>(
      '/api/appearance',
      { method: 'PUT', body: JSON.stringify(appearance) },
      token,
    );
    void savePortalPublicConfigToCloud(res.globalConfig || appearance);
    return res;
  },

  getApprovedSchools: () =>
    requestJson<{ ok: boolean; announcementYear: string; schools: SchoolPublic[] }>('/api/public/schools'),

  getSchoolBySlug: (slug: string) =>
    requestJson<{ ok: boolean; school?: SchoolPublic; error?: string }>(
      `/api/public/schools?slug=${encodeURIComponent(slug)}`,
    ),

  fetchDeltaSync: (since?: string | null, slug?: string) => {
    const params = new URLSearchParams();
    if (since) params.set('since', since);
    if (slug) params.set('slug', slug);
    const qs = params.toString();
    return requestJson<DeltaSyncResponse>(`/api/sync${qs ? `?${qs}` : ''}`);
  },

  verifyStudent: (payload: {
    schoolId: string;
    identifier: string;
    birthDate?: string;
    examToken?: string;
  }) =>
    requestJson<PublicVerificationResponse>('/api/public/verify-student', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  registerSchool: async (payload: Record<string, unknown>) => {
    const res = await mutateAndSignal<{ ok: boolean; school: SchoolPublic; message: string }>(
      '/api/public/register-school',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    if (res.school) void mirrorSchoolToCloud(res.school);
    return res;
  },

  // School Admin Auth & Operations
  loginSchoolAdmin: (emailOrNpsn: string, password: string) =>
    requestJson<{ ok: boolean; token: string; school: SchoolWithAdmin }>('/api/auth/school-admin/login', {
      method: 'POST',
      body: JSON.stringify({ emailOrNpsn, password }),
    }),

  resetSchoolAdminPassword: (email: string, npsn: string, newPassword: string) =>
    requestJson<{ ok: boolean; message: string }>('/api/auth/school-admin/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, npsn, newPassword }),
    }),

  getSchoolAdminDashboard: (token: string) =>
    requestJson<{
      ok: boolean;
      school: SchoolWithAdmin;
      students: StudentRecord[];
      stats: SchoolStats;
      syncLogs: SyncAuditLog[];
    }>('/api/school-admin/dashboard', { method: 'GET' }, token),

  createStudent: (token: string, student: Record<string, unknown>) =>
    mutateAndSignal<{ ok: boolean; student: StudentRecord; stats: SchoolStats }>(
      '/api/school-admin/students',
      { method: 'POST', body: JSON.stringify(student) },
      token,
    ),

  updateStudent: (token: string, studentId: string, student: Record<string, unknown>) =>
    mutateAndSignal<{ ok: boolean; student: StudentRecord; stats: SchoolStats }>(
      `/api/school-admin/students/${encodeURIComponent(studentId)}`,
      { method: 'PUT', body: JSON.stringify(student) },
      token,
    ),

  deleteStudent: (token: string, studentId: string) =>
    mutateAndSignal<{ ok: boolean; stats: SchoolStats }>(
      `/api/school-admin/students/${encodeURIComponent(studentId)}`,
      { method: 'DELETE' },
      token,
    ),

  importStudents: (token: string, rows: Record<string, unknown>[], replaceAll = false) =>
    mutateAndSignal<{
      ok: boolean;
      importedCount: number;
      errors: { row: number; reason: string }[];
      students: StudentRecord[];
      stats: SchoolStats;
      log: SyncAuditLog;
    }>(
      '/api/school-admin/students/import',
      { method: 'POST', body: JSON.stringify({ rows, replaceAll }) },
      token,
    ),

  updateSchoolSettings: async (token: string, settings: Record<string, unknown>) => {
    const res = await mutateAndSignal<{ ok: boolean; school: SchoolWithAdmin }>(
      '/api/school-admin/settings',
      { method: 'PUT', body: JSON.stringify(settings) },
      token,
    );
    if (res.school) void mirrorSchoolToCloud(res.school);
    return res;
  },

  syncDrivePhotos: (
    token: string,
    payload: { folderUrl?: string; entries?: { fileId: string; fileName: string }[] },
  ) =>
    mutateAndSignal<{
      ok: boolean;
      fetchedFromFolder: boolean;
      totalDriveFiles: number;
      matchedCount: number;
      unmatchedFiles: string[];
      students: StudentRecord[];
      stats: SchoolStats;
      school: SchoolWithAdmin;
      log: SyncAuditLog;
      message: string;
    }>(
      '/api/school-admin/students/sync-drive-photos',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  syncDriveSkls: (
    token: string,
    payload: { folderUrl?: string; entries?: { fileId: string; fileName: string }[] },
  ) =>
    mutateAndSignal<{
      ok: boolean;
      fetchedFromFolder: boolean;
      totalDriveFiles: number;
      matchedCount: number;
      unmatchedFiles: string[];
      students: StudentRecord[];
      stats: SchoolStats;
      school: SchoolWithAdmin;
      log: SyncAuditLog;
      message: string;
    }>(
      '/api/school-admin/students/sync-drive-skls',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  // Super Admin Auth & Governance
  getSuperAdminStatus: () =>
    requestJson<{ ok: boolean; envConfigured: boolean; requiresInitialClaim: boolean }>(
      '/api/auth/super-admin/status',
    ),

  claimSuperAdmin: (passcode: string) =>
    requestJson<{ ok: boolean; token: string; message: string }>('/api/auth/super-admin/claim', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  loginSuperAdmin: (passcode: string) =>
    requestJson<{ ok: boolean; token: string }>('/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  getSuperAdminOverview: (token: string) =>
    requestJson<{
      ok: boolean;
      summary: {
        totalSchools: number;
        approvedSchools: number;
        pendingSchools: number;
        suspendedSchools: number;
        totalStudents: number;
        totalLulus: number;
      };
      schools: SchoolWithAdmin[];
      globalConfig: PlatformGlobalConfig;
      syncLogs: SyncAuditLog[];
    }>('/api/super-admin/overview', { method: 'GET' }, token),

  updateSchoolStatus: async (token: string, schoolId: string, status: SchoolStatus) => {
    const res = await mutateAndSignal<{ ok: boolean; school: SchoolWithAdmin }>(
      `/api/super-admin/schools/${encodeURIComponent(schoolId)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
      token,
    );
    if (res.school) void mirrorSchoolToCloud(res.school);
    return res;
  },

  updateSchoolBySuperAdmin: async (token: string, schoolId: string, payload: Record<string, unknown>) => {
    const res = await mutateAndSignal<{ ok: boolean; message: string; school: SchoolWithAdmin }>(
      `/api/super-admin/schools/${encodeURIComponent(schoolId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token,
    );
    if (res.school) void mirrorSchoolToCloud(res.school);
    return res;
  },

  deleteSchoolBySuperAdmin: (token: string, schoolId: string) =>
    mutateAndSignal<{ ok: boolean; message: string }>(
      `/api/super-admin/schools/${encodeURIComponent(schoolId)}`,
      { method: 'DELETE' },
      token,
    ),

  setSchoolAdminPassword: (token: string, schoolId: string, password: string) =>
    requestJson<{ ok: boolean; message: string; school: SchoolWithAdmin }>(
      `/api/super-admin/schools/${encodeURIComponent(schoolId)}/set-password`,
      { method: 'POST', body: JSON.stringify({ password }) },
      token,
    ),

  updateGlobalConfig: async (token: string, config: Partial<PlatformGlobalConfig>) => {
    const res = await mutateAndSignal<{ ok: boolean; globalConfig: PlatformGlobalConfig }>(
      '/api/super-admin/global-config',
      { method: 'PUT', body: JSON.stringify(config) },
      token,
    );
    if (res.globalConfig) void savePortalPublicConfigToCloud(res.globalConfig);
    return res;
  },

  // Always try live server / Netlify Function proxy first (even if DB env vars are unset)
  testAppsScriptConnection: (token: string, appsScriptUrl: string) =>
    requestJson<{ ok: boolean; remoteResponse: unknown }>(
      '/api/super-admin/test-apps-script',
      { method: 'POST', body: JSON.stringify({ appsScriptUrl }) },
      token,
      true,
    ),
};
