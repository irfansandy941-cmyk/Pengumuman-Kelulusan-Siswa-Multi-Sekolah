import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  GraduationCap,
  ImagePlus,
  KeyRound,
  LogOut,
  Menu,
  Palette,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import { portalApi } from '../lib/api';
import {
  FIREBASE_PUBLIC_SUMMARY,
  googleSignIn,
  initGoogleAuth,
  logoutGoogle,
  subscribeSyncSignal,
} from '../lib/firebase';
import {
  mirrorSchoolToCloud,
  savePortalPublicConfigToCloud,
} from '../lib/firestoreSync';
import { RoleGuard } from '../middleware/roleGuard';
import {
  FIRESTORE_SCHEMA_DOCS,
  KODE_GS_SOURCE,
  SPREADSHEET_SCHEMA_DOCS,
} from '../templates/kodeGsTemplate';
import {
  CLIENT_MIDDLEWARE_DOC,
  CUSTOM_CLAIM_ADMIN_SDK_DOC,
  FIREBASE_JWT_RULES_DOC,
} from '../templates/securityDocs';
import type {
  Jenjang,
  PlatformGlobalConfig,
  RoleSession,
  SchoolStatus,
  SchoolWithAdmin,
  SyncAuditLog,
  TimezoneCode,
} from '../types/portal';
import { processDeviceImageFile } from '../utils/imageUpload';
import { validateSafeImageUrl } from '../utils/portalLogic';
import { decodeClientTokenClaims } from '../utils/roleMiddleware';
import {
  ActionLoadingOverlay,
  runWithMinDuration,
  type ActionLoaderState,
} from './ActionLoadingOverlay';
import { AppearancePanel } from './AppearancePanel';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PasswordInput } from './PasswordInput';

interface SuperAdminPageProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
  onNavigate: (path: string) => void;
  appLogoUrl?: string;
  onAppLogoChange?: (nextLogoUrl: string) => void;
}

type SuperSection =
  | 'overview'
  | 'schools-list'
  | 'config-global'
  | 'kode-gs'
  | 'firebase-jwt'
  | 'client-middleware'
  | 'logs'
  | 'theme';

interface SuperMenuGroup {
  id: string;
  label: string;
  icon: typeof Building2;
  items: { id: SuperSection; label: string }[];
}

export function SuperAdminPage({
  token,
  onTokenChange,
  onNavigate,
  appLogoUrl = '',
  onAppLogoChange,
}: SuperAdminPageProps) {
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [requiresInitialClaim, setRequiresInitialClaim] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [actionLoader, setActionLoader] = useState<ActionLoaderState | null>(null);
  const [uploadingAppLogo, setUploadingAppLogo] = useState(false);
  const appLogoInputRef = useRef<HTMLInputElement | null>(null);
  const autoLoginInFlightRef = useRef(false);

  // Navigation state (compact menu with sub-menus)
  const [activeSection, setActiveSection] = useState<SuperSection>('schools-list');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    governance: true,
    security: true,
    monitoring: false,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Overview state
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [summary, setSummary] = useState({
    totalSchools: 0,
    approvedSchools: 0,
    pendingSchools: 0,
    suspendedSchools: 0,
    totalStudents: 0,
    totalLulus: 0,
  });
  const [schools, setSchools] = useState<SchoolWithAdmin[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncAuditLog[]>([]);
  const [globalConfig, setGlobalConfig] = useState<PlatformGlobalConfig>({
    defaultAppsScriptUrl: '',
    templateSpreadsheetUrl: '',
    announcementYear: '2025/2026',
    maintenanceMode: false,
    updatedAt: '',
  });
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters, Password modal, Edit & Delete School modals
  const [statusFilter, setStatusFilter] = useState<'ALL' | SchoolStatus>('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [pwModalSchool, setPwModalSchool] = useState<SchoolWithAdmin | null>(null);
  const [newSchoolPassword, setNewSchoolPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const [editModalSchool, setEditModalSchool] = useState<SchoolWithAdmin | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    jenjang: 'SMA/MA' as Jenjang,
    npsn: '',
    address: '',
    city: '',
    province: '',
    principalName: '',
    principalNip: '',
    status: 'Approved' as SchoolStatus,
    timezone: 'WIB' as TimezoneCode,
    adminName: '',
    adminEmail: '',
    adminWhatsapp: '',
    newPassword: '',
  });
  const [savingEditSchool, setSavingEditSchool] = useState(false);

  const [deleteModalSchool, setDeleteModalSchool] = useState<SchoolWithAdmin | null>(null);
  const [deletingSchool, setDeletingSchool] = useState(false);

  // Helpers
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingGas, setTestingGas] = useState(false);
  const [copiedDocKey, setCopiedDocKey] = useState<string | null>(null);
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);

  useEffect(() => {
    const unsub = initGoogleAuth((u) => setCloudUser(u));
    return unsub;
  }, []);

  const handleConnectCloudSync = async () => {
    setCloudSyncing(true);
    setBanner(null);
    try {
      const { user } = await googleSignIn();
      setCloudUser(user);
      await savePortalPublicConfigToCloud(globalConfig);
      for (const sc of schools) {
        await mirrorSchoolToCloud(sc);
      }
      setBanner({
        type: 'success',
        text: `Sinkronisasi Cloud Firebase aktif (${user.email || 'Google'}). Konfigurasi, tampilan, logo, dan ${schools.length} sekolah tersinkron otomatis ke semua perangkat.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan akun Google untuk sinkronisasi Cloud.',
      });
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleDisconnectCloudSync = async () => {
    setCloudSyncing(true);
    try {
      await logoutGoogle();
      setCloudUser(null);
      setBanner({ type: 'success', text: 'Sesi akun Google Cloud ditutup.' });
    } finally {
      setCloudSyncing(false);
    }
  };

  useEffect(() => {
    let active = true;
    const checkStatus = async () => {
      setAuthStatusLoading(true);
      try {
        const res = await portalApi.getSuperAdminStatus();
        if (!active) return;
        setRequiresInitialClaim(res.requiresInitialClaim);
      } catch {
        if (!active) return;
        setRequiresInitialClaim(false);
      } finally {
        if (active) setAuthStatusLoading(false);
      }
    };
    void checkStatus();
    return () => {
      active = false;
    };
  }, []);

  const loadOverview = async (authToken: string) => {
    setLoadingOverview(true);
    try {
      const res = await portalApi.getSuperAdminOverview(authToken);
      setSummary(res.summary);
      setSchools(res.schools);
      setGlobalConfig(res.globalConfig);
      setSyncLogs(res.syncLogs);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat data Super Admin.',
      });
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    void loadOverview(token);
    const unsub = subscribeSyncSignal(() => {
      void loadOverview(token);
    });
    return () => unsub();
  }, [token]);

  const roleSession = useMemo<RoleSession>(() => {
    if (!token) return { role: 'guest', token: null, schoolId: null };
    const claims = decodeClientTokenClaims(token);
    return {
      role: claims?.role === 'super_admin' ? 'super_admin' : 'guest',
      token,
      schoolId: null,
    };
  }, [token]);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Auto-login stealth untuk Super Admin saat kata sandi yang diketikkan benar (tanpa tombol login manual)
  useEffect(() => {
    if (token || authStatusLoading || requiresInitialClaim || autoLoginInFlightRef.current) return;
    const candidate = passcode;
    if (candidate.length < 4) return;

    let stale = false;
    const timer = window.setTimeout(async () => {
      if (stale || autoLoginInFlightRef.current) return;
      autoLoginInFlightRef.current = true;
      try {
        const res = await portalApi.loginSuperAdmin(candidate);
        if (stale || !isMountedRef.current) {
          autoLoginInFlightRef.current = false;
          return;
        }
        if (res.ok && res.token) {
          setSubmittingAuth(true);
          setActionLoader({
            variant: 'login',
            title: 'Memverifikasi Akses',
            subtitle: 'Menyiapkan konsol pengelola platform...',
            durationMs: 3000,
          });
          await runWithMinDuration(async () => undefined, 3000);
          if (isMountedRef.current) {
            setActionLoader(null);
            setSubmittingAuth(false);
            setPasscode('');
            onTokenChange(res.token);
          }
        }
      } catch {
        // Diamkan error agar menjaga kerahasiaan akses saat sandi belum tepat
      } finally {
        autoLoginInFlightRef.current = false;
      }
    }, 350);

    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [passcode, token, authStatusLoading, requiresInitialClaim, onTokenChange]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requiresInitialClaim) return;
    setAuthError('');
    if (passcode.length < 8) {
      setAuthError('Kata sandi minimal 8 karakter.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setSubmittingAuth(true);
    setActionLoader({
      variant: 'login',
      title: 'Mengaktifkan Akses',
      subtitle: 'Memvalidasi dan membuka konsol pengelola platform...',
      durationMs: 3000,
    });
    try {
      const res = await runWithMinDuration(() => portalApi.claimSuperAdmin(passcode), 3000);
      setRequiresInitialClaim(false);
      onTokenChange(res.token);
      setPasscode('');
      setConfirmPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Aktivasi gagal.');
    } finally {
      setSubmittingAuth(false);
      setActionLoader(null);
    }
  };

  const handleSuperLogout = async () => {
    setActionLoader({
      variant: 'logout',
      title: 'Keluar dari Konsol Super Admin',
      subtitle: 'Menutup sesi pengelola platform utama secara aman...',
      durationMs: 3000,
    });
    await runWithMinDuration(async () => undefined, 3000);
    setActionLoader(null);
    onTokenChange(null);
  };

  const handleStatusChange = async (schoolId: string, nextStatus: SchoolStatus) => {
    if (!token) return;
    setBanner(null);
    try {
      const res = await portalApi.updateSchoolStatus(token, schoolId, nextStatus);
      setSchools((prev) => prev.map((s) => (s.schoolId === schoolId ? res.school : s)));
      await loadOverview(token);
      setBanner({
        type: 'success',
        text: `Status ${res.school.name} berhasil diubah menjadi ${nextStatus}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah status sekolah.',
      });
    }
  };

  const openEditSchoolModal = (sch: SchoolWithAdmin) => {
    setEditModalSchool(sch);
    setEditForm({
      name: sch.name,
      jenjang: sch.jenjang,
      npsn: sch.npsn,
      address: sch.address,
      city: sch.city,
      province: sch.province,
      principalName: sch.principalName,
      principalNip: sch.principalNip,
      status: sch.status,
      timezone: sch.timezone,
      adminName: sch.admin.adminName,
      adminEmail: sch.admin.adminEmail,
      adminWhatsapp: sch.admin.adminWhatsapp,
      newPassword: '',
    });
  };

  const handleSaveEditSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editModalSchool) return;
    setSavingEditSchool(true);
    setBanner(null);
    try {
      const res = await portalApi.updateSchoolBySuperAdmin(token, editModalSchool.schoolId, {
        name: editForm.name.trim(),
        jenjang: editForm.jenjang,
        npsn: editForm.npsn.trim(),
        address: editForm.address.trim(),
        city: editForm.city.trim(),
        province: editForm.province.trim(),
        principalName: editForm.principalName.trim(),
        principalNip: editForm.principalNip.trim(),
        status: editForm.status,
        timezone: editForm.timezone,
        adminName: editForm.adminName.trim(),
        adminEmail: editForm.adminEmail.trim(),
        adminWhatsapp: editForm.adminWhatsapp.trim(),
        newPassword: editForm.newPassword.trim() || undefined,
      });
      setSchools((prev) =>
        prev.map((s) => (s.schoolId === editModalSchool.schoolId ? res.school : s)),
      );
      setEditModalSchool(null);
      await loadOverview(token);
      setBanner({
        type: 'success',
        text: `Data sekolah ${res.school.name} berhasil diperbarui.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui data sekolah.',
      });
    } finally {
      setSavingEditSchool(false);
    }
  };

  const handleConfirmDeleteSchool = async () => {
    if (!token || !deleteModalSchool) return;
    setDeletingSchool(true);
    setBanner(null);
    try {
      const res = await portalApi.deleteSchoolBySuperAdmin(token, deleteModalSchool.schoolId);
      setSchools((prev) => prev.filter((s) => s.schoolId !== deleteModalSchool.schoolId));
      setDeleteModalSchool(null);
      await loadOverview(token);
      setBanner({
        type: 'success',
        text: res.message || `Akun sekolah ${deleteModalSchool.name} telah dihapus.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun sekolah.',
      });
    } finally {
      setDeletingSchool(false);
    }
  };

  const handleSetSchoolPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !pwModalSchool) return;
    if (newSchoolPassword.length < 8) {
      setBanner({ type: 'error', text: 'Kata sandi Admin Sekolah minimal 8 karakter.' });
      return;
    }
    setSavingPw(true);
    setBanner(null);
    try {
      const res = await portalApi.setSchoolAdminPassword(token, pwModalSchool.schoolId, newSchoolPassword);
      setSchools((prev) => prev.map((s) => (s.schoolId === pwModalSchool.schoolId ? res.school : s)));
      setPwModalSchool(null);
      setNewSchoolPassword('');
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui kata sandi Admin Sekolah.',
      });
    } finally {
      setSavingPw(false);
    }
  };

  const handleUploadAppLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploadingAppLogo(true);
    setBanner(null);
    try {
      const dataUrl = await processDeviceImageFile(file, {
        maxWidth: 320,
        maxHeight: 320,
        preserveTransparency: true,
        maxDataUrlLength: 220_000,
      });
      const nextCfg = { ...globalConfig, appLogoUrl: dataUrl };
      const res = await portalApi.updateGlobalConfig(token, nextCfg);
      setGlobalConfig(res.globalConfig);
      onAppLogoChange?.(res.globalConfig.appLogoUrl || '');
      setBanner({
        type: 'success',
        text: 'Logo aplikasi halaman utama berhasil diperbarui (tidak mengubah logo halaman Admin Sekolah).',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengunggah logo aplikasi.',
      });
    } finally {
      setUploadingAppLogo(false);
      if (appLogoInputRef.current) appLogoInputRef.current.value = '';
    }
  };

  const handleResetAppLogo = async () => {
    if (!token) return;
    setSavingConfig(true);
    setBanner(null);
    try {
      const res = await portalApi.updateGlobalConfig(token, { ...globalConfig, appLogoUrl: '' });
      setGlobalConfig(res.globalConfig);
      onAppLogoChange?.('');
      setBanner({ type: 'success', text: 'Logo aplikasi dikembalikan ke ikon bawaan.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mereset logo aplikasi.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveGlobalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingConfig(true);
    setBanner(null);
    try {
      const res = await portalApi.updateGlobalConfig(token, globalConfig);
      setGlobalConfig(res.globalConfig);
      onAppLogoChange?.(res.globalConfig.appLogoUrl || '');
      setBanner({ type: 'success', text: 'Pengaturan integrasi & logo aplikasi disimpan otomatis.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan global.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestAppsScript = async () => {
    if (!token) return;
    setTestingGas(true);
    setBanner(null);
    try {
      await portalApi.testAppsScriptConnection(token, globalConfig.defaultAppsScriptUrl);
      setBanner({
        type: 'success',
        text: 'Koneksi endpoint Google Apps Script (doGet ?action=health) berhasil merespons.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Pengujian koneksi Apps Script gagal.',
      });
    } finally {
      setTestingGas(false);
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDocKey(key);
      setTimeout(() => setCopiedDocKey(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDownloadKodeGs = () => {
    const blob = new Blob([KODE_GS_SOURCE], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Kode.gs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredSchools = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return schools.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.npsn.includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.admin.adminEmail.toLowerCase().includes(q)
      );
    });
  }, [schools, statusFilter, searchQ]);

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectSection = (section: SuperSection, groupId?: string) => {
    setActiveSection(section);
    if (groupId) setExpandedGroups((prev) => ({ ...prev, [groupId]: true }));
    setMobileMenuOpen(false);
  };

  // --- Protected Super Admin Login / Initial Claim Screen (/super-admin) ---
  if (!token) {
    const hasValidAppLogo = Boolean(appLogoUrl) && validateSafeImageUrl(appLogoUrl);

    return (
      <>
        <ActionLoadingOverlay state={actionLoader} />
        <main className="max-w-sm mx-auto px-4 sm:px-6 py-20 sm:py-28">
          <div
            data-testid="super-admin-stealth-card"
            className="theme-surface border theme-border rounded-2xl p-8 shadow-sm flex flex-col items-center"
          >
            {/* Minimalist Logo Only */}
            <div className="w-16 h-16 rounded-2xl theme-accent-soft border theme-border flex items-center justify-center overflow-hidden p-2 mb-6">
              {hasValidAppLogo ? (
                <img
                  src={appLogoUrl}
                  alt="Logo"
                  className="w-full h-full object-contain"
                />
              ) : (
                <GraduationCap className="w-8 h-8 theme-accent-text" aria-hidden="true" />
              )}
            </div>

            {!authStatusLoading && !requiresInitialClaim && (
              <div className="w-full">
                <PasswordInput
                  id="super-passcode"
                  aria-label="Kata sandi"
                  autoComplete="current-password"
                  autoFocus
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="••••••••"
                  inputClassName="px-4 py-3 text-sm text-center tracking-widest rounded-xl theme-input"
                />
              </div>
            )}

            {!authStatusLoading && requiresInitialClaim && (
              <form onSubmit={handleAuthSubmit} className="w-full space-y-3" noValidate>
                <PasswordInput
                  id="super-passcode"
                  aria-label="Tetapkan kata sandi baru"
                  autoComplete="new-password"
                  autoFocus
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Buat kata sandi (min. 8 kar.)"
                  required
                />
                <PasswordInput
                  id="super-passcode-confirm"
                  aria-label="Konfirmasi kata sandi baru"
                  autoComplete="new-password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Ulangi kata sandi"
                  required
                />
                {authError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{authError}</span>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submittingAuth}
                  data-testid="super-admin-login-btn"
                  className="w-full py-2.5 px-4 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors"
                >
                  {submittingAuth ? 'Memproses...' : 'Aktifkan'}
                </button>
              </form>
            )}
          </div>
        </main>
      </>
    );
  }

  const menuGroups: SuperMenuGroup[] = [
    {
      id: 'governance',
      label: 'Tata Kelola Sekolah',
      icon: Building2,
      items: [
        { id: 'overview', label: 'Ringkasan Platform' },
        { id: 'schools-list', label: `Daftar Sekolah (${summary.totalSchools})` },
      ],
    },
    {
      id: 'security',
      label: 'Integrasi & Keamanan',
      icon: ShieldCheck,
      items: [
        { id: 'config-global', label: 'Konfigurasi Global & Apps Script' },
        { id: 'kode-gs', label: 'Template Kode.gs & Skema' },
        { id: 'firebase-jwt', label: 'Firebase Rules & JWT' },
        { id: 'client-middleware', label: 'Middleware Role Client' },
      ],
    },
    {
      id: 'monitoring',
      label: 'Monitoring & Tampilan',
      icon: Activity,
      items: [
        { id: 'logs', label: `Log Sinkronisasi (${syncLogs.length})` },
        { id: 'theme', label: 'Tema, Font & Animasi' },
      ],
    },
  ];

  const renderSidebarMenu = () => (
    <nav aria-label="Menu Super Admin" className="space-y-2">
      {menuGroups.map((group) => {
        const Icon = group.icon;
        const isExpanded = Boolean(expandedGroups[group.id]);
        const hasActiveChild = group.items.some((item) => item.id === activeSection);
        return (
          <div key={group.id} className="rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              aria-expanded={isExpanded}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold rounded-xl transition-colors ${
                hasActiveChild
                  ? 'theme-accent-soft theme-accent-text'
                  : 'theme-text-secondary hover:theme-surface-muted'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{group.label}</span>
              </span>
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
              )}
            </button>

            {isExpanded && (
              <div className="mt-1 ml-4 pl-3 border-l theme-border space-y-1">
                {group.items.map((item) => {
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectSection(item.id, group.id)}
                      className={`w-full text-left px-3 py-2 text-xs rounded-lg transition-colors ${
                        isActive
                          ? 'theme-accent-btn font-semibold shadow-xs'
                          : 'theme-text-secondary hover:theme-surface-muted hover:theme-text'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <RoleGuard
      session={roleSession}
      allowedRoles={['super_admin']}
      onUnauthorizedRedirect={(path) => {
        onTokenChange(null);
        onNavigate(path);
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <ActionLoadingOverlay state={actionLoader} />
        {/* Compact Header */}
        <div className="theme-surface border theme-border rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Buka menu navigasi Super Admin"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl theme-surface-muted border theme-border theme-text"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <span className="w-10 h-10 rounded-xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text shrink-0">
              <Shield className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] theme-muted truncate">
                Tata Kelola Lintas Sekolah · Tahun Pelajaran {globalConfig.announcementYear}
              </p>
              <h1 className="font-editorial text-lg sm:text-xl font-semibold theme-text truncate">
                Panel Super Admin Platform
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview(token)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium theme-text-secondary theme-surface-muted border theme-border rounded-xl hover:theme-text whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Segarkan
            </button>
            <button
              type="button"
              onClick={() => void handleSuperLogout()}
              data-testid="super-admin-logout-btn"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium theme-text-secondary theme-surface-muted border theme-border rounded-xl hover:theme-text whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Keluar
            </button>
          </div>
        </div>

        {banner && (
          <div
            role={banner.type === 'error' ? 'alert' : 'status'}
            className={`mt-4 p-3.5 rounded-xl border text-xs sm:text-sm flex items-start justify-between gap-3 ${
              banner.type === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            <div className="flex items-start gap-2">
              {banner.type === 'error' ? (
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <span>{banner.text}</span>
            </div>
            <button type="button" onClick={() => setBanner(null)} className="text-xs underline shrink-0">
              Tutup
            </button>
          </div>
        )}

        {mobileMenuOpen && (
          <div className="lg:hidden mt-4 theme-surface border theme-border rounded-2xl p-4">
            {renderSidebarMenu()}
          </div>
        )}

        {/* Two-Column Compact Layout with Sub-Menus */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="hidden lg:block lg:col-span-3 theme-surface border theme-border rounded-2xl p-4 sticky top-20">
            <p className="px-3 pb-2.5 mb-2 border-b theme-border text-[11px] font-semibold uppercase tracking-wider theme-muted">
              Konsol Super Admin
            </p>
            {renderSidebarMenu()}
          </aside>

          <section className="lg:col-span-9 min-w-0">
            {/* 1A. RINGKASAN PLATFORM */}
            {activeSection === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <p className="text-xs theme-muted">Sekolah Aktif (Approved)</p>
                    <p className="font-mono text-3xl font-semibold text-emerald-600 dark:text-emerald-400 mt-2 tabular-nums">
                      {summary.approvedSchools}
                    </p>
                    <p className="text-[11px] theme-muted mt-1 tabular-nums">
                      Total {summary.totalSchools} terdaftar
                    </p>
                  </div>
                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <p className="text-xs theme-muted">Menunggu Verifikasi</p>
                    <p className="font-mono text-3xl font-semibold text-amber-600 dark:text-amber-400 mt-2 tabular-nums">
                      {summary.pendingSchools}
                    </p>
                    <p className="text-[11px] theme-muted mt-1 tabular-nums">
                      Ditangguhkan: {summary.suspendedSchools}
                    </p>
                  </div>
                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <p className="text-xs theme-muted">Total Siswa Lintas Sekolah</p>
                    <p className="font-mono text-3xl font-semibold theme-text mt-2 tabular-nums">
                      {summary.totalStudents}
                    </p>
                    <p className="text-[11px] theme-muted mt-1 tabular-nums">
                      Lulus: {summary.totalLulus} siswa
                    </p>
                  </div>
                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <p className="text-xs theme-muted">Status Infrastruktur</p>
                    <p className="text-base font-semibold theme-text mt-2">
                      {globalConfig.maintenanceMode ? 'Pemeliharaan' : 'Auto-Sync Aktif'}
                    </p>
                    <p className="text-[11px] theme-muted mt-1 font-mono truncate">
                      {FIREBASE_PUBLIC_SUMMARY.projectId}
                    </p>
                  </div>
                </div>

                <div className="theme-surface border theme-border rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-editorial text-lg font-semibold theme-text">
                      Verifikasi Cepat Satuan Pendidikan
                    </h2>
                    <p className="text-xs theme-text-secondary mt-1">
                      Kelola persetujuan sekolah baru, atur kata sandi admin, atau tinjau halaman khusus siswa masing-masing sekolah.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectSection('schools-list', 'governance')}
                    className="px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn"
                  >
                    Buka Daftar Sekolah →
                  </button>
                </div>
              </div>
            )}

            {/* 1B. DAFTAR & VERIFIKASI SEKOLAH */}
            {activeSection === 'schools-list' && (
              <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                <div className="p-5 border-b theme-border flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search
                      className="w-4 h-4 theme-muted absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                      placeholder="Cari sekolah, NPSN, kota, atau email..."
                      aria-label="Cari sekolah terdaftar"
                      className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                    />
                  </div>

                  <div className="flex items-center gap-1 p-1 theme-surface-muted border theme-border rounded-xl">
                    {(['ALL', 'Pending', 'Approved', 'Suspended'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                          statusFilter === st ? 'theme-surface theme-text shadow-xs' : 'theme-muted hover:theme-text'
                        }`}
                      >
                        {st === 'ALL' ? 'Semua' : st}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingOverview ? (
                  <div className="p-8 text-sm theme-muted">Memuat daftar sekolah...</div>
                ) : filteredSchools.length === 0 ? (
                  <div className="p-10 text-center space-y-1.5">
                    <p className="text-sm font-medium theme-text">
                      {schools.length === 0
                        ? 'Belum ada akun sekolah yang terdaftar.'
                        : 'Tidak ada sekolah yang sesuai dengan filter.'}
                    </p>
                    <p className="text-xs theme-muted">
                      {schools.length === 0
                        ? 'Sekolah baru yang mendaftar melalui halaman Daftarkan Sekolah Anda akan muncul di sini.'
                        : 'Ubah kata kunci pencarian atau pilih filter status lainnya.'}
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="theme-surface-muted border-b theme-border text-xs font-semibold theme-text-secondary">
                          <th className="py-3 px-4">Sekolah & NPSN</th>
                          <th className="py-3 px-4">Admin & Kontak</th>
                          <th className="py-3 px-4 text-right">Siswa / Lulus</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Kontrol Akses</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {filteredSchools.map((sch) => (
                          <tr key={sch.schoolId}>
                            <td className="py-3.5 px-4">
                              <div className="font-semibold theme-text">{sch.name}</div>
                              <div className="text-xs theme-muted tabular-nums mt-0.5">
                                {sch.jenjang} · NPSN {sch.npsn} · {sch.city} ({sch.timezone})
                              </div>
                              <button
                                type="button"
                                onClick={() => onNavigate(`/sekolah/${sch.slug}`)}
                                className="inline-flex items-center gap-1 font-mono text-[11px] theme-accent-text hover:underline mt-0.5"
                              >
                                /sekolah/{sch.slug}
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </td>
                            <td className="py-3.5 px-4 text-xs theme-text-secondary">
                              <div className="font-medium theme-text">{sch.admin.adminName}</div>
                              <div>{sch.admin.adminEmail}</div>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold theme-text">{sch.stats?.total ?? 0}</div>
                              <div className="text-emerald-600 dark:text-emerald-400">
                                {sch.stats?.lulus ?? 0} lulus
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-xs font-semibold">
                              <span
                                className={
                                  sch.status === 'Approved'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : sch.status === 'Pending'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-red-600 dark:text-red-400'
                                }
                              >
                                {sch.status}
                              </span>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {sch.status !== 'Approved' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleStatusChange(sch.schoolId, 'Approved')}
                                    className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 whitespace-nowrap"
                                  >
                                    Setujui
                                  </button>
                                )}
                                {sch.status !== 'Suspended' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleStatusChange(sch.schoolId, 'Suspended')}
                                    className="px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg whitespace-nowrap"
                                  >
                                    Tangguhkan
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditSchoolModal(sch)}
                                  data-testid={`edit-school-btn-${sch.schoolId}`}
                                  aria-label={`Edit sekolah ${sch.name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-lg hover:border-[var(--accent-primary)] whitespace-nowrap"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPwModalSchool(sch);
                                    setNewSchoolPassword('');
                                  }}
                                  aria-label={`Atur kata sandi admin untuk ${sch.name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-lg whitespace-nowrap"
                                >
                                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                                  Sandi
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteModalSchool(sch)}
                                  data-testid={`delete-school-btn-${sch.schoolId}`}
                                  aria-label={`Hapus sekolah ${sch.name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg hover:bg-red-500/20 whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  Hapus
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* 2A. KONFIGURASI GLOBAL & APPS SCRIPT */}
            {activeSection === 'config-global' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <form
                  onSubmit={handleSaveGlobalConfig}
                  className="lg:col-span-7 theme-surface border theme-border rounded-2xl p-6 space-y-4"
                >
                  <div className="flex items-center gap-2 pb-3 border-b theme-border">
                    <SlidersHorizontal className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                    <h2 className="font-editorial text-lg font-semibold theme-text">
                      Konfigurasi Global Auto-Sync & Tahun Rilis
                    </h2>
                  </div>

                  <div>
                    <label htmlFor="cfg-gas" className="block text-xs font-medium theme-text-secondary mb-1.5">
                      URL Web App Google Apps Script Default (Kode.gs)
                    </label>
                    <input
                      id="cfg-gas"
                      type="url"
                      value={globalConfig.defaultAppsScriptUrl}
                      onChange={(e) =>
                        setGlobalConfig((p) => ({ ...p, defaultAppsScriptUrl: e.target.value }))
                      }
                      placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>

                  <div>
                    <label htmlFor="cfg-sheet" className="block text-xs font-medium theme-text-secondary mb-1.5">
                      Tautan Google Spreadsheet Template Master
                    </label>
                    <input
                      id="cfg-sheet"
                      type="url"
                      value={globalConfig.templateSpreadsheetUrl}
                      onChange={(e) =>
                        setGlobalConfig((p) => ({ ...p, templateSpreadsheetUrl: e.target.value }))
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="cfg-year" className="block text-xs font-medium theme-text-secondary mb-1.5">
                        Tahun Pelajaran Aktif
                      </label>
                      <input
                        id="cfg-year"
                        type="text"
                        value={globalConfig.announcementYear}
                        onChange={(e) =>
                          setGlobalConfig((p) => ({ ...p, announcementYear: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 text-sm font-mono rounded-xl theme-input"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-xs font-medium theme-text-secondary cursor-pointer">
                        <input
                          type="checkbox"
                          checked={globalConfig.maintenanceMode}
                          onChange={(e) =>
                            setGlobalConfig((p) => ({ ...p, maintenanceMode: e.target.checked }))
                          }
                          className="rounded"
                        />
                        Aktifkan Mode Pemeliharaan
                      </label>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-wrap items-center gap-2.5">
                    <button
                      type="submit"
                      disabled={savingConfig}
                      className="px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                    >
                      {savingConfig ? 'Menyimpan...' : 'Simpan Konfigurasi Global'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestAppsScript()}
                      disabled={testingGas || !globalConfig.defaultAppsScriptUrl}
                      className="px-4 py-2 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-xl disabled:opacity-50"
                    >
                      {testingGas ? 'Menguji Endpoint...' : 'Uji Koneksi Apps Script'}
                    </button>
                  </div>
                </form>

                <div className="lg:col-span-5 space-y-5">
                  {/* Pengaturan Logo Aplikasi (Khusus Halaman Utama) */}
                  <div
                    data-testid="app-logo-settings-card"
                    className="theme-surface border theme-border rounded-2xl p-6 space-y-4"
                  >
                    <div className="pb-3 border-b theme-border flex items-center gap-2">
                      <ImagePlus className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />
                      <h2 className="font-editorial text-lg font-semibold theme-text">
                        Logo Aplikasi (Halaman Utama)
                      </h2>
                    </div>
                    <p className="text-xs theme-muted leading-relaxed">
                      Logo ini hanya mengubah tampilan logo pada halaman utama (beranda login) dan tidak memengaruhi logo pada halaman Panel Admin Sekolah.
                    </p>
                    <div className="flex items-center gap-4">
                      <div className="w-16 h-16 rounded-2xl theme-surface-muted border theme-border overflow-hidden flex items-center justify-center p-2 shrink-0">
                        {globalConfig.appLogoUrl && validateSafeImageUrl(globalConfig.appLogoUrl) ? (
                          <img
                            src={globalConfig.appLogoUrl}
                            alt="Pratinjau Logo Aplikasi"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <GraduationCap className="w-7 h-7 theme-muted" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={appLogoInputRef}
                          id="super-app-logo-file"
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleUploadAppLogo(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingAppLogo}
                          onClick={() => appLogoInputRef.current?.click()}
                          data-testid="upload-app-logo-btn"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          {uploadingAppLogo ? 'Mengunggah...' : 'Unggah Logo Aplikasi'}
                        </button>
                        {globalConfig.appLogoUrl && (
                          <button
                            type="button"
                            disabled={savingConfig}
                            onClick={() => void handleResetAppLogo()}
                            data-testid="reset-app-logo-btn"
                            className="px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                          >
                            Reset Bawaan
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="theme-surface border theme-border rounded-2xl p-6 space-y-4">
                    <h2 className="font-editorial text-lg font-semibold theme-text pb-3 border-b theme-border">
                      Sinkronisasi Cloud Firebase Lintas Perangkat
                    </h2>
                    <dl className="divide-y divide-[var(--border-subtle)] text-xs">
                      <div className="py-2 flex justify-between gap-4">
                        <dt className="theme-muted">Project ID</dt>
                        <dd className="font-mono theme-text">{FIREBASE_PUBLIC_SUMMARY.projectId}</dd>
                      </div>
                      <div className="py-2 flex justify-between gap-4">
                        <dt className="theme-muted">Database ID</dt>
                        <dd className="font-mono theme-text truncate max-w-[180px]">
                          {FIREBASE_PUBLIC_SUMMARY.firestoreDatabaseId}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-xs theme-muted leading-relaxed">
                      Hubungkan akun Google Anda untuk menyinkronkan tema, font, animasi latar, logo aplikasi, dan data sekolah secara real-time ke seluruh perangkat.
                    </p>
                    {cloudUser ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl theme-surface-muted border theme-border">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold theme-text truncate">
                            {cloudUser.displayName || cloudUser.email}
                          </p>
                          <p className="text-[11px] theme-muted truncate">{cloudUser.email}</p>
                        </div>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={() => void handleDisconnectCloudSync()}
                          className="px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline shrink-0"
                        >
                          Putuskan
                        </button>
                      </div>
                    ) : (
                      <GoogleSignInButton
                        label={cloudSyncing ? 'Menyinkronkan...' : 'Hubungkan Cloud Firebase (Google)'}
                        disabled={cloudSyncing}
                        onClick={() => void handleConnectCloudSync()}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 2B. TEMPLATE KODE.GS & SKEMA DATA */}
            {activeSection === 'kode-gs' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <h3 className="font-editorial text-base font-semibold theme-text">
                      Skema Kolom Google Spreadsheet
                    </h3>
                    <div className="mt-3 space-y-3">
                      {SPREADSHEET_SCHEMA_DOCS.map((sh) => (
                        <div key={sh.sheetName} className="pb-3 border-b theme-border last:border-0 last:pb-0">
                          <p className="text-xs font-semibold font-mono theme-text">Sheet: {sh.sheetName}</p>
                          <p className="text-[11px] theme-muted mt-0.5">{sh.purpose}</p>
                          <p className="mt-1.5 font-mono text-[11px] leading-relaxed theme-text-secondary theme-surface-muted border theme-border rounded-lg p-2.5">
                            {sh.columns.join(' | ')}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="theme-surface border theme-border rounded-2xl p-5">
                    <h3 className="font-editorial text-base font-semibold theme-text">
                      Skema Koleksi Firebase Firestore
                    </h3>
                    <div className="mt-3 space-y-3">
                      {FIRESTORE_SCHEMA_DOCS.map((col) => (
                        <div key={col.path} className="pb-3 border-b theme-border last:border-0 last:pb-0">
                          <p className="text-xs font-semibold font-mono theme-accent-text">{col.path}</p>
                          <p className="text-[11px] theme-muted mt-0.5">Akses: {col.access}</p>
                          <p className="text-xs theme-text-secondary mt-1 leading-relaxed">{col.fields}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b theme-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-editorial text-base font-semibold theme-text">
                        Template Google Apps Script (Kode.gs)
                      </h3>
                      <p className="text-xs theme-muted mt-0.5">
                        Endpoint doGet / doPost untuk auto-sync Spreadsheet & Firestore.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyText('kode-gs', KODE_GS_SOURCE)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-lg"
                      >
                        {copiedDocKey === 'kode-gs' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedDocKey === 'kode-gs' ? 'Tersalin' : 'Salin'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadKodeGs}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-accent-btn"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh Kode.gs
                      </button>
                    </div>
                  </div>
                  <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-80 leading-relaxed">
                    <code>{KODE_GS_SOURCE}</code>
                  </pre>
                </div>
              </div>
            )}

            {/* 2C. FIREBASE SECURITY RULES & CUSTOM JWT CLAIMS */}
            {activeSection === 'firebase-jwt' && (
              <div className="space-y-5">
                <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b theme-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-editorial text-lg font-semibold theme-text">
                        Firebase Security Rules — Isolasi Klaim JWT school_id
                      </h2>
                      <p className="text-xs theme-text-secondary mt-1">
                        Memastikan setiap Admin Sekolah hanya dapat membaca & menulis dokumen yang memiliki <code className="font-mono">school_id</code> sesuai klaim custom JWT (<code className="font-mono">request.auth.token.school_id</code>).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('rules', FIREBASE_JWT_RULES_DOC)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-accent-btn"
                    >
                      {copiedDocKey === 'rules' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedDocKey === 'rules' ? 'Tersalin' : 'Salin Rules'}
                    </button>
                  </div>
                  <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-96 leading-relaxed">
                    <code>{FIREBASE_JWT_RULES_DOC}</code>
                  </pre>
                </div>

                <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b theme-border flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-editorial text-base font-semibold theme-text">
                        Penetapan Custom Claim JWT (Firebase Admin SDK)
                      </h3>
                      <p className="text-xs theme-muted mt-0.5">
                        Dijalankan di backend / Cloud Functions saat Super Admin menyetujui sekolah.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('claims', CUSTOM_CLAIM_ADMIN_SDK_DOC)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-lg"
                    >
                      {copiedDocKey === 'claims' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedDocKey === 'claims' ? 'Tersalin' : 'Salin'}
                    </button>
                  </div>
                  <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                    <code>{CUSTOM_CLAIM_ADMIN_SDK_DOC}</code>
                  </pre>
                </div>
              </div>
            )}

            {/* 2D. CLIENT ROLE MIDDLEWARE */}
            {activeSection === 'client-middleware' && (
              <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b theme-border flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-editorial text-lg font-semibold theme-text">
                      Middleware Validasi Role di Sisi Client
                    </h2>
                    <p className="text-xs theme-text-secondary mt-1">
                      Mengevaluasi peran Super Admin, Admin Sekolah (termasuk verifikasi <code className="font-mono">school_id</code>), dan Siswa sebelum merender halaman terproteksi.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('mw', CLIENT_MIDDLEWARE_DOC)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-accent-btn"
                  >
                    {copiedDocKey === 'mw' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedDocKey === 'mw' ? 'Tersalin' : 'Salin Kode'}
                  </button>
                </div>
                <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-96 leading-relaxed">
                  <code>{CLIENT_MIDDLEWARE_DOC}</code>
                </pre>
              </div>
            )}

            {/* 3A. LOG SINKRONISASI */}
            {activeSection === 'logs' && (
              <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b theme-border">
                  <h2 className="font-editorial text-lg font-semibold theme-text">
                    Log Sinkronisasi Otomatis Lintas Sekolah
                  </h2>
                </div>
                {syncLogs.length === 0 ? (
                  <div className="p-8 text-sm theme-muted">Belum ada catatan sinkronisasi.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="theme-surface-muted border-b theme-border text-xs theme-text-secondary">
                          <th className="py-3 px-4">Waktu</th>
                          <th className="py-3 px-4">Sekolah</th>
                          <th className="py-3 px-4">Arah</th>
                          <th className="py-3 px-4 text-right">Baris</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Pesan Audit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {syncLogs.map((log) => (
                          <tr key={log.logId}>
                            <td className="py-3 px-4 font-mono text-xs tabular-nums theme-muted whitespace-nowrap">
                              {new Date(log.createdAt).toLocaleString('id-ID')}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium theme-text text-xs">{log.schoolName}</div>
                              <div className="font-mono text-[11px] theme-muted">{log.schoolId}</div>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs theme-text-secondary">{log.direction}</td>
                            <td className="py-3 px-4 font-mono text-xs text-right tabular-nums theme-text">
                              {log.recordCount}
                            </td>
                            <td className="py-3 px-4 text-xs font-semibold">
                              <span
                                className={
                                  log.status === 'success'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }
                              >
                                {log.status === 'success' ? 'Berhasil' : 'Error'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-xs theme-text-secondary">{log.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* 3B. TEMA, FONT & ANIMASI */}
            {activeSection === 'theme' && (
              <div className="theme-surface border theme-border rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b theme-border">
                  <Palette className="w-5 h-5 theme-accent-text" aria-hidden="true" />
                  <h2 className="font-editorial text-xl font-semibold theme-text">
                    Pengaturan Tema, Font & Animasi Latar
                  </h2>
                </div>
                <AppearancePanel authToken={token} />
              </div>
            )}
          </section>
        </div>

        {/* Edit School Account Modal */}
        {editModalSchool && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-school-modal-title"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-2xl w-full p-6 my-8 shadow-2xl">
              <div className="flex items-center justify-between pb-3 border-b theme-border">
                <div>
                  <h2 id="edit-school-modal-title" className="font-editorial text-lg font-semibold theme-text">
                    Edit Akun Sekolah
                  </h2>
                  <p className="text-xs theme-muted font-mono mt-0.5">{editModalSchool.schoolId}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditModalSchool(null)}
                  aria-label="Tutup modal edit sekolah"
                  className="p-1.5 rounded-lg theme-surface-muted theme-text-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditSchool} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-sch-name" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nama Resmi Sekolah *
                    </label>
                    <input
                      id="edit-sch-name"
                      type="text"
                      value={editForm.name}
                      onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-jenjang" className="block text-xs font-medium theme-text-secondary mb-1">
                      Jenjang
                    </label>
                    <select
                      id="edit-sch-jenjang"
                      value={editForm.jenjang}
                      onChange={(e) => setEditForm((p) => ({ ...p, jenjang: e.target.value as Jenjang }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    >
                      <option value="SD/MI">SD / MI</option>
                      <option value="SMP/MTs">SMP / MTs</option>
                      <option value="SMA/MA">SMA / MA</option>
                      <option value="SMK/MAK">SMK / MAK</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-sch-npsn" className="block text-xs font-medium theme-text-secondary mb-1">
                      NPSN *
                    </label>
                    <input
                      id="edit-sch-npsn"
                      type="text"
                      value={editForm.npsn}
                      onChange={(e) => setEditForm((p) => ({ ...p, npsn: e.target.value.replace(/[^0-9]/g, '') }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-city" className="block text-xs font-medium theme-text-secondary mb-1">
                      Kabupaten / Kota *
                    </label>
                    <input
                      id="edit-sch-city"
                      type="text"
                      value={editForm.city}
                      onChange={(e) => setEditForm((p) => ({ ...p, city: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-province" className="block text-xs font-medium theme-text-secondary mb-1">
                      Provinsi *
                    </label>
                    <input
                      id="edit-sch-province"
                      type="text"
                      value={editForm.province}
                      onChange={(e) => setEditForm((p) => ({ ...p, province: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-sch-address" className="block text-xs font-medium theme-text-secondary mb-1">
                      Alamat Sekolah
                    </label>
                    <input
                      id="edit-sch-address"
                      type="text"
                      value={editForm.address}
                      onChange={(e) => setEditForm((p) => ({ ...p, address: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-principal" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nama Kepala Sekolah
                    </label>
                    <input
                      id="edit-sch-principal"
                      type="text"
                      value={editForm.principalName}
                      onChange={(e) => setEditForm((p) => ({ ...p, principalName: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-nip" className="block text-xs font-medium theme-text-secondary mb-1">
                      NIP Kepala Sekolah
                    </label>
                    <input
                      id="edit-sch-nip"
                      type="text"
                      value={editForm.principalNip}
                      onChange={(e) => setEditForm((p) => ({ ...p, principalNip: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-status" className="block text-xs font-medium theme-text-secondary mb-1">
                      Status Akun
                    </label>
                    <select
                      id="edit-sch-status"
                      value={editForm.status}
                      onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value as SchoolStatus }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Approved">Approved</option>
                      <option value="Suspended">Suspended</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-sch-tz" className="block text-xs font-medium theme-text-secondary mb-1">
                      Zona Waktu
                    </label>
                    <select
                      id="edit-sch-tz"
                      value={editForm.timezone}
                      onChange={(e) => setEditForm((p) => ({ ...p, timezone: e.target.value as TimezoneCode }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    >
                      <option value="WIB">WIB</option>
                      <option value="WITA">WITA</option>
                      <option value="WIT">WIT</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-sch-admin-name" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nama Admin Sekolah *
                    </label>
                    <input
                      id="edit-sch-admin-name"
                      type="text"
                      value={editForm.adminName}
                      onChange={(e) => setEditForm((p) => ({ ...p, adminName: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-admin-email" className="block text-xs font-medium theme-text-secondary mb-1">
                      Email Admin Sekolah *
                    </label>
                    <input
                      id="edit-sch-admin-email"
                      type="email"
                      value={editForm.adminEmail}
                      onChange={(e) => setEditForm((p) => ({ ...p, adminEmail: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-admin-wa" className="block text-xs font-medium theme-text-secondary mb-1">
                      WhatsApp Admin
                    </label>
                    <input
                      id="edit-sch-admin-wa"
                      type="tel"
                      value={editForm.adminWhatsapp}
                      onChange={(e) => setEditForm((p) => ({ ...p, adminWhatsapp: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sch-new-pw" className="block text-xs font-medium theme-text-secondary mb-1">
                      Kata Sandi Baru (Opsional, min. 8 kar.)
                    </label>
                    <PasswordInput
                      id="edit-sch-new-pw"
                      value={editForm.newPassword}
                      onChange={(e) => setEditForm((p) => ({ ...p, newPassword: e.target.value }))}
                      placeholder="Kosongkan jika tidak diubah"
                      inputClassName="px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t theme-border">
                  <button
                    type="button"
                    onClick={() => setEditModalSchool(null)}
                    className="px-4 py-2 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-xl"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={savingEditSchool}
                    data-testid="save-edit-school-btn"
                    className="px-5 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                  >
                    {savingEditSchool ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Delete School Confirmation Modal */}
        {deleteModalSchool && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-school-modal-title"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-md w-full p-6 shadow-2xl">
              <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
                <Trash2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h2 id="delete-school-modal-title" className="font-editorial text-lg font-semibold theme-text">
                  Hapus Akun Sekolah?
                </h2>
              </div>
              <p className="text-sm theme-text-secondary mt-3 leading-relaxed">
                Anda akan menghapus permanen akun <strong className="theme-text">{deleteModalSchool.name}</strong>{' '}
                (NPSN <span className="font-mono">{deleteModalSchool.npsn}</span>) beserta seluruh data siswa dan log sinkronisasi milik sekolah tersebut.
              </p>
              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteModalSchool(null)}
                  className="px-4 py-2 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deletingSchool}
                  onClick={() => void handleConfirmDeleteSchool()}
                  data-testid="confirm-delete-school-btn"
                  className="px-4 py-2 text-xs font-semibold rounded-xl bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {deletingSchool ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Set / Reset School Admin Password Modal */}
        {pwModalSchool && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pw-modal-title"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-md w-full p-6 shadow-2xl">
              <h2 id="pw-modal-title" className="font-editorial text-lg font-semibold theme-text">
                Atur Kata Sandi Admin Sekolah
              </h2>
              <p className="text-xs theme-muted mt-1">
                {pwModalSchool.name} ({pwModalSchool.admin.adminEmail})
              </p>
              <form onSubmit={handleSetSchoolPassword} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="reset-school-pw" className="block text-xs font-medium theme-text-secondary mb-1.5">
                    Kata Sandi Baru (min. 8 karakter)
                  </label>
                  <PasswordInput
                    id="reset-school-pw"
                    value={newSchoolPassword}
                    onChange={(e) => setNewSchoolPassword(e.target.value)}
                    placeholder="Masukkan kata sandi baru untuk operator sekolah"
                    inputClassName="px-3 py-2 text-sm rounded-xl theme-input"
                    required
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPwModalSchool(null)}
                    className="px-3.5 py-2 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-xl"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={savingPw}
                    className="px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                  >
                    {savingPw ? 'Menyimpan...' : 'Simpan Kata Sandi'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </RoleGuard>
  );
}
