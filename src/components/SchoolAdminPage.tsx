import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderSync,
  GraduationCap,
  ImagePlus,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Menu,
  Palette,
  PenTool,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Stamp,
  Trash2,
  Unlock,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import { portalApi } from '../lib/api';
import {
  ensureWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleSignIn,
  initGoogleAuth,
  logoutGoogle,
  subscribeSyncSignal,
} from '../lib/firebase';
import {
  deleteStudentFromCloud,
  mirrorSchoolToCloud,
  mirrorStudentsToCloud,
} from '../lib/firestoreSync';
import {
  getSpreadsheetMeta,
  listDriveFilesInFolder,
  listUserSpreadsheets,
  readStudentsFromSheet,
  writeStudentsToSheet,
  type WorkspaceSpreadsheetMeta,
  type WorkspaceSpreadsheetSummary,
} from '../lib/googleWorkspace';
import { RoleGuard } from '../middleware/roleGuard';
import type {
  GraduationStatus,
  LoginMethod,
  RoleSession,
  SchoolStats,
  SchoolWithAdmin,
  SklMode,
  SklTemplateConfig,
  StudentRecord,
  SyncAuditLog,
  TimezoneCode,
} from '../types/portal';
import { processDeviceImageFile } from '../utils/imageUpload';
import {
  downloadSchoolRecapPdf,
  downloadStudentImportTemplateXlsx,
  downloadStudentSklPdf,
  exportStudentsToXlsx,
} from '../utils/pdfExport';
import {
  extractGoogleDriveFileId,
  extractGoogleDriveFolderId,
  formatReleaseDisplay,
  getReleaseState,
  validateSafeImageUrl,
} from '../utils/portalLogic';
import { decodeClientTokenClaims } from '../utils/roleMiddleware';
import {
  ActionLoadingOverlay,
  runWithMinDuration,
  type ActionLoaderState,
} from './ActionLoadingOverlay';
import { AppearancePanel } from './AppearancePanel';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PasswordInput } from './PasswordInput';
import { SchoolCrest } from './SchoolCrest';
import { SklDocumentView } from './SklDocumentView';
import { SklTemplateEditor } from './SklTemplateEditor';

interface SchoolAdminPageProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
  onNavigate: (path: string) => void;
  appLogoUrl?: string;
}

type SchoolMenuSection =
  | 'overview'
  | 'student-link'
  | 'students-list'
  | 'students-import'
  | 'students-drive-photos'
  | 'settings-release'
  | 'settings-skl-design'
  | 'settings-letterhead'
  | 'settings-messages'
  | 'settings-theme'
  | 'reports-export'
  | 'reports-logs';

interface MenuGroupDef {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  items: { id: SchoolMenuSection; label: string }[];
}

const EMPTY_STUDENT_FORM = {
  studentId: '',
  nisn: '',
  nis: '',
  name: '',
  className: '',
  major: '',
  birthPlace: '',
  birthDate: '2008-01-01',
  examToken: '',
  status: 'LULUS' as GraduationStatus,
  averageScore: '',
  sklNumber: '',
  notes: '',
  photoUrl: '',
  sklDriveUrl: '',
};

export function SchoolAdminPage({
  token,
  onTokenChange,
  onNavigate,
  appLogoUrl,
}: SchoolAdminPageProps) {
  const [emailOrNpsn, setEmailOrNpsn] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginSuccessMsg, setLoginSuccessMsg] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [actionLoader, setActionLoader] = useState<ActionLoaderState | null>(null);

  // Forgot password modal state (Email + NPSN verification)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotNpsn, setForgotNpsn] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);

  // Google Drive NISN photo & SKL sync state
  const [driveFolderUrl, setDriveFolderUrl] = useState('');
  const [driveManualMapping, setDriveManualMapping] = useState('');
  const [syncingDrivePhotos, setSyncingDrivePhotos] = useState(false);
  const [driveSyncSummary, setDriveSyncSummary] = useState<{
    matchedCount: number;
    totalDriveFiles: number;
    unmatchedFiles: string[];
    message: string;
  } | null>(null);
  const [syncingDriveSkls, setSyncingDriveSkls] = useState(false);
  const [driveSklResult, setDriveSklResult] = useState<{
    matchedCount: number;
    totalDriveFiles: number;
    message: string;
  } | null>(null);

  // Google Workspace (Sheets + Drive OAuth) state
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [userSpreadsheets, setUserSpreadsheets] = useState<WorkspaceSpreadsheetSummary[]>([]);
  const [sheetUrlOrId, setSheetUrlOrId] = useState('');
  const [sheetMeta, setSheetMeta] = useState<WorkspaceSpreadsheetMeta | null>(null);
  const [selectedSheetTab, setSelectedSheetTab] = useState('');
  const [sheetWriteConfirmOpen, setSheetWriteConfirmOpen] = useState(false);

  // Scoped dashboard state
  const [activeSection, setActiveSection] = useState<SchoolMenuSection>('overview');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    dashboard: true,
    students: true,
    settings: false,
    reports: false,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [school, setSchool] = useState<SchoolWithAdmin | null>(null);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [stats, setStats] = useState<SchoolStats>({ total: 0, lulus: 0, tidakLulus: 0, ditunda: 0, passRate: 0 });
  const [syncLogs, setSyncLogs] = useState<SyncAuditLog[]>([]);
  const [loadingDash, setLoadingDash] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Student filters, preview & modal
  const [searchQ, setSearchQ] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | GraduationStatus>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [studentForm, setStudentForm] = useState(EMPTY_STUDENT_FORM);
  const [savingStudent, setSavingStudent] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [previewStudent, setPreviewStudent] = useState<StudentRecord | null>(null);

  // File refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const regionalLogoInputRef = useRef<HTMLInputElement | null>(null);
  const sigInputRef = useRef<HTMLInputElement | null>(null);
  const stampInputRef = useRef<HTMLInputElement | null>(null);
  const studentPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [importingFile, setImportingFile] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'logo' | 'regionalLogo' | 'signature' | 'stamp' | null>(null);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState({
    name: '',
    address: '',
    city: '',
    province: '',
    principalName: '',
    principalNip: '',
    principalSignatureUrl: '',
    schoolStampUrl: '',
    logoUrl: '',
    regionalLogoUrl: '',
    timezone: 'WIB' as TimezoneCode,
    releaseAt: '',
    isReleaseLocked: false,
    loginMethod: 'dob' as LoginMethod,
    letterHeaderTitle: '',
    letterHeaderSubtitle: '',
    letterNumberPrefix: '',
    letterCity: '',
    signerTitle: '',
    passMessage: '',
    failMessage: '',
    pendingMessage: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const hydrateSettingsForm = (sch: SchoolWithAdmin) => {
    setDriveFolderUrl(sch.drivePhotoFolderUrl || '');
    setSettingsForm({
      name: sch.name,
      address: sch.address,
      city: sch.city,
      province: sch.province,
      principalName: sch.principalName,
      principalNip: sch.principalNip,
      principalSignatureUrl: sch.principalSignatureUrl || '',
      schoolStampUrl: sch.schoolStampUrl || '',
      logoUrl: sch.logoUrl,
      regionalLogoUrl: sch.regionalLogoUrl || '',
      timezone: sch.timezone,
      releaseAt: sch.releaseAt ? sch.releaseAt.slice(0, 16) : '',
      isReleaseLocked: sch.isReleaseLocked,
      loginMethod: sch.loginMethod,
      letterHeaderTitle: sch.letterHeaderTitle,
      letterHeaderSubtitle: sch.letterHeaderSubtitle,
      letterNumberPrefix: sch.letterNumberPrefix,
      letterCity: sch.letterCity,
      signerTitle: sch.signerTitle,
      passMessage: sch.passMessage,
      failMessage: sch.failMessage,
      pendingMessage: sch.pendingMessage,
    });
  };

  const loadDashboard = async (authToken: string) => {
    setLoadingDash(true);
    try {
      const res = await portalApi.getSchoolAdminDashboard(authToken);
      setSchool(res.school);
      setStudents(res.students);
      setStats(res.stats);
      setSyncLogs(res.syncLogs);
      hydrateSettingsForm(res.school);
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat dashboard sekolah.',
      });
    } finally {
      setLoadingDash(false);
    }
  };

  useEffect(() => {
    const unsubAuth = initGoogleAuth((u) => {
      setGoogleUser(u);
      if (!u) {
        setUserSpreadsheets([]);
        setSheetMeta(null);
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!token) {
      setSchool(null);
      setStudents([]);
      setSyncLogs([]);
      setPreviewStudent(null);
      return;
    }
    void loadDashboard(token);
    // Real-time multi-device sync signal listener
    const unsubSync = subscribeSyncSignal(() => {
      void loadDashboard(token);
    });
    return () => unsubSync();
  }, [token]);

  const roleSession = useMemo<RoleSession>(() => {
    if (!token) return { role: 'guest', token: null, schoolId: null };
    const claims = decodeClientTokenClaims(token);
    return {
      role: claims?.role === 'school_admin' ? 'school_admin' : 'guest',
      token,
      schoolId: claims?.schoolId || school?.schoolId || null,
      email: school?.admin.adminEmail,
    };
  }, [token, school]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginSuccessMsg('');
    if (!emailOrNpsn.trim() || !password) {
      setLoginError('Masukkan Email Resmi / NPSN dan Kata Sandi Admin Sekolah.');
      return;
    }
    setLoggingIn(true);
    setActionLoader({
      variant: 'login',
      title: 'Memverifikasi Admin Sekolah',
      subtitle: 'Memeriksa kredensial operator dan menyiapkan ruang kerja sekolah Anda...',
      durationMs: 3000,
    });
    try {
      const res = await runWithMinDuration(
        () => portalApi.loginSchoolAdmin(emailOrNpsn.trim(), password),
        3000,
      );
      onTokenChange(res.token);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoggingIn(false);
      setActionLoader(null);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError('');
    if (!forgotEmail.trim() || !forgotNpsn.trim()) {
      setForgotError('Email Resmi Admin dan NPSN wajib diisi.');
      return;
    }
    if (forgotNewPassword.length < 8) {
      setForgotError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setForgotSubmitting(true);
    try {
      const res = await portalApi.resetSchoolAdminPassword(
        forgotEmail.trim(),
        forgotNpsn.trim(),
        forgotNewPassword,
      );
      setForgotOpen(false);
      setForgotNewPassword('');
      setForgotConfirmPassword('');
      setEmailOrNpsn(forgotEmail.trim());
      setLoginError('');
      setLoginSuccessMsg(res.message || 'Kata sandi berhasil diperbarui. Silakan masuk.');
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.');
    } finally {
      setForgotSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setActionLoader({
      variant: 'logout',
      title: 'Keluar dari Panel Sekolah',
      subtitle: 'Menyimpan sesi dan menutup akses operator sekolah dengan aman...',
      durationMs: 3000,
    });
    await runWithMinDuration(async () => undefined, 3000);
    setActionLoader(null);
    onTokenChange(null);
    setSchool(null);
    setStudents([]);
    setBannerMsg(null);
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const selectSection = (section: SchoolMenuSection, groupId?: string) => {
    setActiveSection(section);
    if (groupId) {
      setExpandedGroups((prev) => ({ ...prev, [groupId]: true }));
    }
    setMobileMenuOpen(false);
  };

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set).sort();
  }, [students]);

  const filteredStudents = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return students.filter((s) => {
      if (classFilter !== 'ALL' && s.className !== classFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.nisn.toLowerCase().includes(q) ||
        s.nis.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q) ||
        s.major.toLowerCase().includes(q)
      );
    });
  }, [students, searchQ, classFilter, statusFilter]);

  const openAddStudent = () => {
    setEditingId(null);
    setStudentForm(EMPTY_STUDENT_FORM);
    setModalOpen(true);
  };

  const openEditStudent = (st: StudentRecord) => {
    setEditingId(st.studentId);
    setStudentForm({
      studentId: st.studentId,
      nisn: st.nisn,
      nis: st.nis,
      name: st.name,
      className: st.className,
      major: st.major,
      birthPlace: st.birthPlace,
      birthDate: st.birthDate,
      examToken: st.examToken,
      status: st.status,
      averageScore: st.averageScore !== null ? String(st.averageScore) : '',
      sklNumber: st.sklNumber,
      notes: st.notes,
      photoUrl: st.photoUrl || '',
      sklDriveUrl: st.sklDriveUrl || '',
    });
    setModalOpen(true);
  };

  const handleStudentPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setBannerMsg(null);
    try {
      const dataUrl = await processDeviceImageFile(file, {
        maxWidth: 360,
        maxHeight: 480,
        preserveTransparency: false,
        maxDataUrlLength: 220_000,
      });
      setStudentForm((prev) => ({ ...prev, photoUrl: dataUrl }));
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memproses foto siswa.',
      });
    } finally {
      setUploadingPhoto(false);
      if (studentPhotoInputRef.current) studentPhotoInputRef.current.value = '';
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingStudent(true);
    setBannerMsg(null);
    try {
      const payload = {
        ...studentForm,
        averageScore: studentForm.averageScore.trim() === '' ? null : Number(studentForm.averageScore),
      };
      if (editingId) {
        const res = await portalApi.updateStudent(token, editingId, payload);
        const updatedList = students.map((s) => (s.studentId === editingId ? res.student : s));
        setStudents(updatedList);
        setStats(res.stats);
        if (school) void mirrorStudentsToCloud(school, [res.student]);
        setBannerMsg({
          type: 'success',
          text: `Data siswa ${res.student.name} diperbarui & tersinkronisasi otomatis.`,
        });
        setModalOpen(false);
      } else {
        setModalOpen(false);
        setActionLoader({
          variant: 'add-student',
          title: 'Menambahkan Data Siswa',
          subtitle: `Menyimpan data ${studentForm.name || 'siswa baru'} dan menyinkronkan ke database...`,
          durationMs: 3000,
        });
        const res = await runWithMinDuration(
          () => portalApi.createStudent(token, payload),
          3000,
        );
        const updatedList = [...students, res.student];
        setStudents(updatedList);
        setStats(res.stats);
        if (school) void mirrorStudentsToCloud(school, [res.student]);
        setBannerMsg({
          type: 'success',
          text: `Siswa ${res.student.name} ditambahkan & tersinkronisasi otomatis.`,
        });
      }
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan data siswa.' });
    } finally {
      setSavingStudent(false);
      setActionLoader(null);
    }
  };

  const handleDeleteStudent = async (st: StudentRecord) => {
    if (!token) return;
    setBannerMsg(null);
    setActionLoader({
      variant: 'delete-student',
      title: 'Menghapus Data Siswa',
      subtitle: `Menghapus data ${st.name} (${st.nisn}) dan memperbarui arsip kelulusan...`,
      durationMs: 3000,
    });
    try {
      const res = await runWithMinDuration(
        () => portalApi.deleteStudent(token, st.studentId),
        3000,
      );
      const updatedList = students.filter((item) => item.studentId !== st.studentId);
      setStudents(updatedList);
      setStats(res.stats);
      if (school) void deleteStudentFromCloud(school.schoolId, st);
      setBannerMsg({ type: 'success', text: `Data ${st.name} dihapus & tersinkronisasi otomatis.` });
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus siswa.' });
    } finally {
      setActionLoader(null);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setImportingFile(true);
    setBannerMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const firstSheet = workbook.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
        defval: '',
      });
      const res = await portalApi.importStudents(token, rows, false);
      setStudents(res.students);
      setStats(res.stats);
      setSyncLogs((prev) => [res.log, ...prev]);
      if (school) void mirrorStudentsToCloud(school, res.students);
      if (school) void mirrorStudentsToCloud(school, res.students);
      setBannerMsg({
        type: 'success',
        text: `Impor & sinkronisasi otomatis selesai: ${res.importedCount} data siswa diperbarui${res.errors.length ? ` (${res.errors.length} baris dilewati)` : ''}.`,
      });
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor berkas.' });
    } finally {
      setImportingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // --- Google Workspace OAuth & Sheets Helpers ---
  const handleConnectGoogleWorkspace = async () => {
    setGoogleBusy(true);
    setBannerMsg(null);
    try {
      const { user, accessToken } = await googleSignIn();
      setGoogleUser(user);
      const sheets = await listUserSpreadsheets(accessToken);
      setUserSpreadsheets(sheets);
      if (school) {
        void mirrorSchoolToCloud(school);
        if (students.length > 0) void mirrorStudentsToCloud(school, students);
      }
      setBannerMsg({
        type: 'success',
        text: `Akun Google ${user.email || ''} berhasil terhubung untuk Google Sheets, Drive & sinkronisasi Cloud Firebase.`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan akun Google.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleDisconnectGoogleWorkspace = async () => {
    setGoogleBusy(true);
    try {
      await logoutGoogle();
      setGoogleUser(null);
      setUserSpreadsheets([]);
      setSheetMeta(null);
      setSelectedSheetTab('');
      setBannerMsg({ type: 'success', text: 'Koneksi Google Workspace diputuskan.' });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleRefreshUserSpreadsheets = async () => {
    setGoogleBusy(true);
    setBannerMsg(null);
    try {
      const accessToken = await ensureWorkspaceAccessToken();
      const sheets = await listUserSpreadsheets(accessToken);
      setUserSpreadsheets(sheets);
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat daftar Google Sheets.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleInspectSpreadsheet = async (targetIdOrUrl?: string) => {
    const target = (targetIdOrUrl ?? sheetUrlOrId).trim();
    if (!target) {
      setBannerMsg({ type: 'error', text: 'Pilih atau masukkan tautan Google Spreadsheet terlebih dahulu.' });
      return;
    }
    setGoogleBusy(true);
    setBannerMsg(null);
    try {
      const accessToken = await ensureWorkspaceAccessToken();
      const meta = await getSpreadsheetMeta(accessToken, target);
      setSheetUrlOrId(meta.spreadsheetId);
      setSheetMeta(meta);
      setSelectedSheetTab(meta.sheets[0]?.title || '');
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal membaca informasi Google Spreadsheet.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleImportFromGoogleSheet = async () => {
    if (!token || !sheetMeta || !selectedSheetTab) return;
    setGoogleBusy(true);
    setBannerMsg(null);
    try {
      const accessToken = await ensureWorkspaceAccessToken();
      const { rows } = await readStudentsFromSheet(accessToken, sheetMeta.spreadsheetId, selectedSheetTab);
      if (rows.length === 0) {
        setBannerMsg({
          type: 'error',
          text: `Tab "${selectedSheetTab}" kosong atau hanya berisi header tanpa baris siswa.`,
        });
        return;
      }
      const res = await portalApi.importStudents(token, rows, false);
      setStudents(res.students);
      setStats(res.stats);
      setSyncLogs((prev) => [res.log, ...prev]);
      setBannerMsg({
        type: 'success',
        text: `Berhasil mengimpor ${res.importedCount} siswa dari Google Sheets "${sheetMeta.title}" (Tab: ${selectedSheetTab})${res.errors.length ? ` · ${res.errors.length} baris dilewati` : ''}.`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengimpor data dari Google Sheets.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleConfirmWriteToGoogleSheet = async () => {
    if (!sheetMeta || !selectedSheetTab) return;
    setSheetWriteConfirmOpen(false);
    setGoogleBusy(true);
    setBannerMsg(null);
    try {
      const accessToken = await ensureWorkspaceAccessToken();
      const result = await writeStudentsToSheet(accessToken, sheetMeta.spreadsheetId, selectedSheetTab, students);
      setBannerMsg({
        type: 'success',
        text: `Berhasil menyinkronkan ${students.length} data siswa ke Google Sheets "${sheetMeta.title}" (${result.updatedRange}).`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menulis data ke Google Sheets.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const uploadSchoolAssetFile = async (
    target: 'logo' | 'regionalLogo' | 'signature' | 'stamp',
    file: File,
  ) => {
    if (!token) return;
    setUploadingAsset(target);
    setBannerMsg(null);
    try {
      const dataUrl = await processDeviceImageFile(file, {
        maxWidth: target === 'signature' ? 520 : 420,
        maxHeight: target === 'signature' ? 240 : 420,
        preserveTransparency: true,
        maxDataUrlLength: 220_000,
      });
      const fieldKey =
        target === 'logo'
          ? 'logoUrl'
          : target === 'regionalLogo'
            ? 'regionalLogoUrl'
            : target === 'signature'
              ? 'principalSignatureUrl'
              : 'schoolStampUrl';

      setSettingsForm((prev) => ({ ...prev, [fieldKey]: dataUrl }));
      // Auto-save immediately so uploaded logos/signatures/stamps never get lost on refresh
      const res = await portalApi.updateSchoolSettings(token, { [fieldKey]: dataUrl });
      setSchool(res.school);
      hydrateSettingsForm(res.school);
      const labels: Record<typeof target, string> = {
        logo: 'Logo Sekolah',
        regionalLogo: 'Logo Provinsi/Kabupaten',
        signature: 'Tanda Tangan Kepala Sekolah',
        stamp: 'Cap / Stempel Sekolah',
      };
      setBannerMsg({
        type: 'success',
        text: `${labels[target]} berhasil diunggah dan tersimpan otomatis.`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memproses berkas gambar.',
      });
    } finally {
      setUploadingAsset(null);
    }
  };

  const removeSchoolAssetField = async (fieldKey: 'logoUrl' | 'regionalLogoUrl' | 'principalSignatureUrl' | 'schoolStampUrl') => {
    if (!token) return;
    setSavingSettings(true);
    try {
      setSettingsForm((prev) => ({ ...prev, [fieldKey]: '' }));
      const res = await portalApi.updateSchoolSettings(token, { [fieldKey]: '' });
      setSchool(res.school);
      hydrateSettingsForm(res.school);
      setBannerMsg({ type: 'success', text: 'Gambar dihapus dan perubahan tersimpan otomatis.' });
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus gambar.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSchoolAssetUpload = async (
    target: 'logo' | 'regionalLogo' | 'signature' | 'stamp',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadSchoolAssetFile(target, file);
    if (target === 'logo' && logoInputRef.current) logoInputRef.current.value = '';
    if (target === 'regionalLogo' && regionalLogoInputRef.current) regionalLogoInputRef.current.value = '';
    if (target === 'signature' && sigInputRef.current) sigInputRef.current.value = '';
    if (target === 'stamp' && stampInputRef.current) stampInputRef.current.value = '';
  };

  const handleToggleLock = async () => {
    if (!token || !school) return;
    setSavingSettings(true);
    setBannerMsg(null);
    try {
      const currentState = getReleaseState(school);
      const shouldLockNow = currentState.canAccess;
      const res = await portalApi.updateSchoolSettings(
        token,
        shouldLockNow
          ? { isReleaseLocked: true }
          : { isReleaseLocked: false, unlockNow: true },
      );
      setSchool(res.school);
      hydrateSettingsForm(res.school);
      setBannerMsg({
        type: 'success',
        text: shouldLockNow
          ? 'Pengumuman sekolah kini TERKUNCI dari akses publik.'
          : 'Pengumuman resmi SEGERA DIBUKA. Siswa kini dapat langsung mengecek kelulusan pada halaman sekolah.',
      });
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal mengubah status kunci.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingSettings(true);
    setBannerMsg(null);
    try {
      const res = await portalApi.updateSchoolSettings(token, {
        ...settingsForm,
        releaseAt:
          settingsForm.releaseAt.length === 16 ? `${settingsForm.releaseAt}:00` : settingsForm.releaseAt,
      });
      setSchool(res.school);
      hydrateSettingsForm(res.school);
      setBannerMsg({
        type: 'success',
        text: 'Pengaturan sekolah & tanda tangan digital disimpan dan disinkronkan otomatis.',
      });
    } catch (err) {
      setBannerMsg({ type: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSklConfig = async (sklConfig: SklTemplateConfig, silent = false) => {
    if (!token) return;
    if (!silent) {
      setSavingSettings(true);
      setBannerMsg(null);
    }
    try {
      const res = await portalApi.updateSchoolSettings(token, { sklConfig });
      setSchool(res.school);
      if (!silent) {
        hydrateSettingsForm(res.school);
        setBannerMsg({
          type: 'success',
          text: 'Desain Kop Surat & isi SKL berhasil disimpan dan langsung aktif pada cetak SKL.',
        });
      }
    } catch (err) {
      if (!silent) {
        setBannerMsg({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal menyimpan desain SKL.',
        });
      }
    } finally {
      if (!silent) setSavingSettings(false);
    }
  };

  const handleUpdateSklMode = async (sklMode: SklMode, sklDriveFolderUrl?: string) => {
    if (!token) return;
    setSavingSettings(true);
    setBannerMsg(null);
    try {
      const res = await portalApi.updateSchoolSettings(token, {
        sklMode,
        ...(sklDriveFolderUrl !== undefined ? { sklDriveFolderUrl } : {}),
      });
      setSchool(res.school);
      setBannerMsg({
        type: 'success',
        text:
          sklMode === 'drive'
            ? 'Mode SKL dialihkan ke SKL Upload dari Google Drive (PDF).'
            : 'Mode SKL dialihkan ke SKL Otomatis dari Aplikasi.',
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah mode SKL.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncDriveSkls = async (folderUrl: string, manualText: string) => {
    if (!token) return;
    setSyncingDriveSkls(true);
    setBannerMsg(null);
    setDriveSklResult(null);
    try {
      const entries: { fileId: string; fileName: string }[] = [];
      const lines = manualText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const rawLine of lines) {
        const parts = rawLine.split(/[|,;\t]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const fileId = extractGoogleDriveFileId(parts[1]);
          if (fileId) entries.push({ fileId, fileName: `${parts[0]}.pdf` });
        }
      }

      // If signed into Google Workspace and folder URL provided, list PDFs directly via Drive API v3 (supports private folders!)
      const accessToken = getWorkspaceAccessToken();
      const folderId = extractGoogleDriveFolderId(folderUrl);
      if (entries.length === 0 && accessToken && folderId) {
        const driveFiles = await listDriveFilesInFolder(accessToken, folderId, 'pdf');
        for (const f of driveFiles) {
          entries.push({ fileId: f.fileId, fileName: f.fileName });
        }
      }

      const res = await portalApi.syncDriveSkls(token, {
        folderUrl: folderUrl.trim() || undefined,
        entries: entries.length > 0 ? entries : undefined,
      });

      setStudents(res.students);
      setStats(res.stats);
      setSchool(res.school);
      setSyncLogs((prev) => [res.log, ...prev]);
      void mirrorStudentsToCloud(res.school, res.students);
      void mirrorStudentsToCloud(res.school, res.students);
      setDriveSklResult({
        matchedCount: res.matchedCount,
        totalDriveFiles: res.totalDriveFiles,
        message: res.message,
      });
      setBannerMsg({ type: 'success', text: res.message });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyinkronkan SKL PDF dari Google Drive.',
      });
    } finally {
      setSyncingDriveSkls(false);
    }
  };

  const handleSyncDrivePhotos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSyncingDrivePhotos(true);
    setBannerMsg(null);
    setDriveSyncSummary(null);

    try {
      const manualEntries: { fileId: string; fileName: string }[] = [];
      const lines = driveManualMapping
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      for (const rawLine of lines) {
        const parts = rawLine.split(/[|,;\t]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const nisnOrName = parts[0];
          const urlPart = parts[1];
          const fileId = extractGoogleDriveFileId(urlPart);
          if (fileId) {
            manualEntries.push({ fileId, fileName: `${nisnOrName}.jpg` });
          }
        }
      }

      // If connected with Google Workspace, read folder directly via Drive API v3 (supports private folders too)
      const accessToken = getWorkspaceAccessToken();
      const folderId = extractGoogleDriveFolderId(driveFolderUrl);
      if (manualEntries.length === 0 && accessToken && folderId) {
        const driveFiles = await listDriveFilesInFolder(accessToken, folderId, 'image');
        for (const f of driveFiles) {
          manualEntries.push({ fileId: f.fileId, fileName: f.fileName });
        }
      }

      if (!driveFolderUrl.trim() && manualEntries.length === 0) {
        setBannerMsg({
          type: 'error',
          text: 'Masukkan link folder Google Drive atau daftar pemetaan NISN | Link File Drive terlebih dahulu.',
        });
        setSyncingDrivePhotos(false);
        return;
      }

      const res = await portalApi.syncDrivePhotos(token, {
        folderUrl: driveFolderUrl.trim() || undefined,
        entries: manualEntries.length > 0 ? manualEntries : undefined,
      });

      setStudents(res.students);
      setStats(res.stats);
      setSchool(res.school);
      setSyncLogs((prev) => [res.log, ...prev]);
      setDriveSyncSummary({
        matchedCount: res.matchedCount,
        totalDriveFiles: res.totalDriveFiles,
        unmatchedFiles: res.unmatchedFiles,
        message: res.message,
      });
      setBannerMsg({
        type: 'success',
        text: res.message,
      });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyinkronkan foto siswa dari Google Drive.',
      });
    } finally {
      setSyncingDrivePhotos(false);
    }
  };

  const handleCopyStudentLink = async () => {
    if (!school) return;
    const url = `${window.location.origin}/sekolah/${school.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  // --- Homepage / Unauthenticated Admin Sekolah Login ---
  if (!token) {
    const safeMainAppLogo =
      appLogoUrl && validateSafeImageUrl(appLogoUrl) ? appLogoUrl : '';

    return (
      <>
        <ActionLoadingOverlay state={actionLoader} />
        <main className="max-w-md mx-auto px-4 sm:px-6 py-12 sm:py-20">
          <div
            data-testid="school-admin-login-card"
            className="theme-surface border theme-border rounded-2xl p-7 sm:p-9 shadow-sm"
          >
            <div className="flex items-center gap-3">
              {safeMainAppLogo ? (
                <span className="w-12 h-12 rounded-2xl bg-white border theme-border flex items-center justify-center overflow-hidden p-1 shrink-0">
                  <img
                    src={safeMainAppLogo}
                    alt="Logo Aplikasi"
                    data-testid="main-login-app-logo"
                    className="w-full h-full object-contain"
                  />
                </span>
              ) : (
                <span className="w-11 h-11 rounded-2xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text shrink-0">
                  <GraduationCap className="w-5 h-5" aria-hidden="true" />
                </span>
              )}
              <div>
                <p className="text-xs font-medium theme-muted">Portal Pengumuman Kelulusan</p>
                <h1 className="font-editorial text-2xl font-semibold theme-text leading-tight">
                  Login Admin Sekolah
                </h1>
              </div>
            </div>

            {loginSuccessMsg && (
              <div
                role="status"
                className="mt-4 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs sm:text-sm text-emerald-800 dark:text-emerald-300 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{loginSuccessMsg}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="mt-6 space-y-4" noValidate>
              <div>
                <label htmlFor="admin-email-npsn" className="block text-xs font-medium theme-text-secondary mb-1.5">
                  Email Resmi Admin atau NPSN
                </label>
                <input
                  id="admin-email-npsn"
                  type="text"
                  autoComplete="username"
                  value={emailOrNpsn}
                  onChange={(e) => setEmailOrNpsn(e.target.value)}
                  placeholder="operator@sekolah.sch.id atau NPSN"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="admin-password" className="block text-xs font-medium theme-text-secondary">
                    Kata Sandi Admin Sekolah
                  </label>
                  <button
                    type="button"
                    data-testid="forgot-password-btn"
                    onClick={() => {
                      setForgotError('');
                      setForgotEmail(emailOrNpsn.includes('@') ? emailOrNpsn : '');
                      setForgotNpsn(/^\d{6,12}$/.test(emailOrNpsn.trim()) ? emailOrNpsn.trim() : '');
                      setForgotNewPassword('');
                      setForgotConfirmPassword('');
                      setForgotOpen(true);
                    }}
                    className="text-[11px] font-medium theme-accent-text hover:underline"
                  >
                    Lupa Kata Sandi?
                  </button>
                </div>
                <PasswordInput
                  id="admin-password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  required
                />
              </div>

              {loginError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs sm:text-sm text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loggingIn}
                data-testid="school-admin-login-btn"
                className="w-full py-3 px-4 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors"
              >
                {loggingIn ? 'Memeriksa Kredensial...' : 'Masuk Panel Admin Sekolah'}
              </button>
            </form>

            <div className="mt-6 pt-5 border-t theme-border flex items-center justify-between gap-2 text-xs theme-muted">
              <span>Belum mendaftarkan sekolah?</span>
              <button
                type="button"
                onClick={() => onNavigate('/daftar-sekolah')}
                className="font-semibold theme-accent-text hover:underline whitespace-nowrap"
              >
                Daftarkan Sekolah
              </button>
            </div>
          </div>
        </main>

        {/* Modal Lupa Kata Sandi (Konfirmasi Email + NPSN) */}
        {forgotOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-password-title"
            data-testid="forgot-password-modal"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b theme-border">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                  <h2 id="forgot-password-title" className="font-editorial text-lg font-semibold theme-text">
                    Reset Kata Sandi Admin
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setForgotOpen(false)}
                  aria-label="Tutup modal lupa kata sandi"
                  className="p-1.5 rounded-lg theme-surface-muted theme-text-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs theme-text-secondary leading-relaxed">
                Konfirmasi identitas akun sekolah Anda menggunakan <strong>Email Resmi Admin</strong> dan <strong>NPSN Sekolah</strong> yang terdaftar untuk mengatur kata sandi baru.
              </p>

              <form onSubmit={handleResetPassword} className="space-y-3.5" noValidate>
                <div>
                  <label htmlFor="forgot-email" className="block text-xs font-medium theme-text-secondary mb-1">
                    Email Resmi Admin Sekolah *
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="operator@sekolah.sch.id"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="forgot-npsn" className="block text-xs font-medium theme-text-secondary mb-1">
                    NPSN Sekolah *
                  </label>
                  <input
                    id="forgot-npsn"
                    type="text"
                    value={forgotNpsn}
                    onChange={(e) => setForgotNpsn(e.target.value)}
                    placeholder="Contoh: 20100123"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl theme-input"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="forgot-new-pass" className="block text-xs font-medium theme-text-secondary mb-1">
                    Kata Sandi Baru (min. 8 karakter) *
                  </label>
                  <PasswordInput
                    id="forgot-new-pass"
                    autoComplete="new-password"
                    value={forgotNewPassword}
                    onChange={(e) => setForgotNewPassword(e.target.value)}
                    placeholder="Masukkan kata sandi baru"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="forgot-confirm-pass" className="block text-xs font-medium theme-text-secondary mb-1">
                    Konfirmasi Kata Sandi Baru *
                  </label>
                  <PasswordInput
                    id="forgot-confirm-pass"
                    autoComplete="new-password"
                    value={forgotConfirmPassword}
                    onChange={(e) => setForgotConfirmPassword(e.target.value)}
                    placeholder="Ulangi kata sandi baru"
                    required
                  />
                </div>

                {forgotError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{forgotError}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotOpen(false)}
                    className="px-4 py-2 text-xs font-medium theme-text-secondary theme-surface-muted border theme-border rounded-xl"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={forgotSubmitting}
                    data-testid="forgot-password-submit-btn"
                    className="px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                  >
                    {forgotSubmitting ? 'Memverifikasi...' : 'Simpan Kata Sandi Baru'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </>
    );
  }

  // Preview individual student SKL directly from Admin panel
  if (previewStudent && school) {
    return (
      <SklDocumentView
        school={school}
        student={previewStudent}
        onBack={() => setPreviewStudent(null)}
      />
    );
  }

  const releaseState = school ? getReleaseState(school) : null;
  const studentPortalFullUrl = school ? `${window.location.origin}/sekolah/${school.slug}` : '';

  const menuGroups: MenuGroupDef[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      items: [
        { id: 'overview', label: 'Ringkasan & Statistik' },
        { id: 'student-link', label: 'Tautan Cek Kelulusan Siswa' },
      ],
    },
    {
      id: 'students',
      label: 'Manajemen Siswa',
      icon: Users,
      items: [
        { id: 'students-list', label: `Daftar Siswa (${stats.total})` },
        { id: 'students-import', label: 'Impor & Google Sheets' },
        { id: 'students-drive-photos', label: 'Foto Siswa Google Drive (NISN)' },
      ],
    },
    {
      id: 'settings',
      label: 'Pengaturan Sekolah',
      icon: Settings,
      items: [
        { id: 'settings-release', label: 'Jadwal Rilis & Verifikasi' },
        { id: 'settings-skl-design', label: 'Desain Kop & Isi SKL' },
        { id: 'settings-letterhead', label: 'Logo, TTD & Cap Sekolah' },
        { id: 'settings-messages', label: 'Pesan Status Kelulusan' },
        { id: 'settings-theme', label: 'Tema, Font & Animasi' },
      ],
    },
    {
      id: 'reports',
      label: 'Laporan & Arsip',
      icon: FileSpreadsheet,
      items: [
        { id: 'reports-export', label: 'Ekspor Rekap PDF & Excel' },
        { id: 'reports-logs', label: 'Riwayat Sinkronisasi Otomatis' },
      ],
    },
  ];

  const renderSidebarMenu = () => (
    <nav aria-label="Menu Admin Sekolah" className="space-y-2">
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
      allowedRoles={['school_admin']}
      requireTenantMatch
      targetSchoolId={school?.schoolId || null}
      onUnauthorizedRedirect={(path) => {
        onTokenChange(null);
        onNavigate(path);
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <ActionLoadingOverlay state={actionLoader} />
        {/* Compact Workspace Top Strip */}
        <div className="theme-surface border theme-border rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Buka menu navigasi admin"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl theme-surface-muted border theme-border theme-text"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            {school && <SchoolCrest logoUrl={school.logoUrl} schoolName={school.name} size="md" />}
            <div className="min-w-0">
              <p className="text-[11px] theme-muted font-mono tabular-nums truncate">
                Tenant: {school?.schoolId || '...'} · NPSN {school?.npsn}
              </p>
              <h1 className="font-editorial text-lg sm:text-xl font-semibold theme-text truncate">
                {school?.name || 'Memuat Sekolah...'}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {school && (
              <button
                type="button"
                onClick={handleToggleLock}
                disabled={savingSettings}
                data-testid="toggle-announcement-lock-btn"
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
                  releaseState?.canAccess
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : school.isReleaseLocked
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                      : 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300'
                }`}
              >
                {releaseState?.canAccess ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                    Terbuka Publik
                  </>
                ) : school.isReleaseLocked ? (
                  <>
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Terkunci (Klik Buka)
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Terjadwal (Buka Sekarang)
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              data-testid="school-admin-logout-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium theme-text-secondary theme-surface-muted border theme-border rounded-xl hover:theme-text whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Keluar
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {bannerMsg && (
          <div
            role={bannerMsg.type === 'error' ? 'alert' : 'status'}
            className={`mt-4 p-3.5 rounded-xl border text-xs sm:text-sm flex items-start justify-between gap-3 ${
              bannerMsg.type === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            <div className="flex items-start gap-2">
              {bannerMsg.type === 'error' ? (
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <span>{bannerMsg.text}</span>
            </div>
            <button type="button" onClick={() => setBannerMsg(null)} className="text-xs underline shrink-0">
              Tutup
            </button>
          </div>
        )}

        {/* Mobile Sub-Menu Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden mt-4 theme-surface border theme-border rounded-2xl p-4">
            {renderSidebarMenu()}
          </div>
        )}

        {/* Two-Column Compact Layout: Sidebar Menu (with Sub-Menus) + Active Panel */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="hidden lg:block lg:col-span-3 theme-surface border theme-border rounded-2xl p-4 sticky top-20">
            <p className="px-3 pb-2.5 mb-2 border-b theme-border text-[11px] font-semibold uppercase tracking-wider theme-muted">
              Menu Navigasi Sekolah
            </p>
            {renderSidebarMenu()}
          </aside>

          <section className="lg:col-span-9 min-w-0">
            {loadingDash || !school ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 theme-surface border theme-border rounded-2xl animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                {/* 1A. DASHBOARD -> RINGKASAN & STATISTIK */}
                {activeSection === 'overview' && (
                  <div className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      <div className="theme-surface border theme-border rounded-2xl p-5">
                        <p className="text-xs theme-muted">Total Siswa Terdaftar</p>
                        <p className="font-mono text-3xl font-semibold theme-text mt-2 tabular-nums">
                          {stats.total}
                        </p>
                        <p className="text-[11px] theme-muted mt-1 truncate">{school.schoolId}</p>
                      </div>
                      <div className="theme-surface border theme-border rounded-2xl p-5">
                        <p className="text-xs theme-muted">Dinyatakan Lulus</p>
                        <p className="font-mono text-3xl font-semibold text-emerald-600 dark:text-emerald-400 mt-2 tabular-nums">
                          {stats.lulus}
                        </p>
                        <p className="text-[11px] theme-muted mt-1 tabular-nums">
                          Kelulusan {stats.passRate}%
                        </p>
                      </div>
                      <div className="theme-surface border theme-border rounded-2xl p-5">
                        <p className="text-xs theme-muted">Tidak Lulus / Ditunda</p>
                        <p className="font-mono text-3xl font-semibold text-amber-600 dark:text-amber-400 mt-2 tabular-nums">
                          {stats.tidakLulus} / {stats.ditunda}
                        </p>
                        <p className="text-[11px] theme-muted mt-1">Tidak Lulus · Ditunda</p>
                      </div>
                      <div className="theme-surface border theme-border rounded-2xl p-5">
                        <p className="text-xs theme-muted">Status Pengumuman</p>
                        <p className="text-base font-semibold theme-text mt-2">
                          {releaseState?.canAccess
                            ? 'Terbuka Publik'
                            : school.isReleaseLocked
                              ? 'Terkunci Manual'
                              : 'Hitung Mundur'}
                        </p>
                        <p className="text-[11px] theme-muted mt-1 tabular-nums">
                          Auto-Sync Aktif · {school.timezone}
                        </p>
                      </div>
                    </div>

                    {/* Prominent Dedicated Per-School Student Portal Link Card */}
                    <div
                      data-testid="school-student-link-card"
                      className="theme-surface border theme-border rounded-2xl p-6 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2 text-xs font-semibold theme-accent-text">
                            <Link2 className="w-4 h-4" aria-hidden="true" />
                            <span>Halaman Cek Kelulusan Khusus Sekolah Anda</span>
                          </div>
                          <h2 className="font-editorial text-lg font-semibold theme-text mt-1">
                            Tautan Khusus Siswa {school.name}
                          </h2>
                          <p className="text-xs theme-text-secondary mt-1">
                            Bagikan tautan khusus di bawah ini kepada siswa. Setiap sekolah memiliki halaman cek kelulusan terpisah.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/sekolah/${school.slug}`)}
                          data-testid="open-student-portal-link-btn"
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          Buka Halaman Siswa
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 p-3 rounded-xl theme-surface-muted border theme-border">
                        <code className="flex-1 text-xs font-mono theme-text truncate select-all">
                          {studentPortalFullUrl}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyStudentLink}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text hover:opacity-90 whitespace-nowrap"
                        >
                          {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedLink ? 'Tersalin' : 'Salin Link'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t theme-border text-xs theme-muted">
                        <span className="tabular-nums">
                          Jadwal rilis: <strong className="theme-text">{formatReleaseDisplay(school.releaseAt, school.timezone)}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => selectSection('students-list', 'students')}
                          className="font-semibold theme-accent-text hover:underline"
                        >
                          Kelola Data Siswa →
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 1B. DASHBOARD -> TAUTAN CEK KELULUSAN SISWA */}
                {activeSection === 'student-link' && (
                  <div className="theme-surface border theme-border rounded-2xl p-6 space-y-5">
                    <div>
                      <h2 className="font-editorial text-xl font-semibold theme-text">
                        Tautan Halaman Cek Kelulusan Siswa
                      </h2>
                      <p className="text-sm theme-text-secondary mt-1">
                        Halaman publik khusus untuk siswa {school.name}. Siswa tidak perlu mencari nama sekolah secara manual saat mengakses tautan ini.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl theme-surface-muted border theme-border space-y-3">
                      <p className="text-xs font-medium theme-muted">URL Resmi Portal Siswa Sekolah</p>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        <code className="flex-1 px-3 py-2.5 rounded-lg theme-surface border theme-border text-xs font-mono theme-text break-all">
                          {studentPortalFullUrl}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyStudentLink}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl theme-surface border theme-border theme-text whitespace-nowrap"
                        >
                          {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedLink ? 'Tersalin' : 'Salin URL'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/sekolah/${school.slug}`)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Pratinjau Portal Siswa
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                      <div className="p-4 rounded-xl theme-surface-muted border theme-border">
                        <p className="text-xs theme-muted">Jadwal Rilis Aktif</p>
                        <p className="text-sm font-semibold theme-text mt-1 tabular-nums">
                          {formatReleaseDisplay(school.releaseAt, school.timezone)}
                        </p>
                      </div>
                      <div className="p-4 rounded-xl theme-surface-muted border theme-border flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs theme-muted">Kontrol Kunci Instan</p>
                          <p className="text-sm font-semibold theme-text mt-1">
                            {releaseState?.canAccess
                              ? 'Terbuka Publik Sekarang'
                              : school.isReleaseLocked
                                ? 'Sedang Dikunci'
                                : 'Menunggu Jadwal Rilis'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleToggleLock}
                          disabled={savingSettings}
                          className="px-3.5 py-2 text-xs font-semibold rounded-xl theme-accent-btn whitespace-nowrap"
                        >
                          {releaseState?.canAccess ? 'Kunci Sekarang' : 'Buka Pengumuman Sekarang'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2A. MANAJEMEN SISWA -> DAFTAR & KELOLA SISWA */}
                {activeSection === 'students-list' && (
                  <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                    <div className="p-5 border-b theme-border flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search
                            className="w-4 h-4 theme-muted absolute left-3 top-1/2 -translate-y-1/2"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={searchQ}
                            onChange={(e) => setSearchQ(e.target.value)}
                            placeholder="Cari NISN, nama, kelas..."
                            aria-label="Cari data siswa"
                            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                          />
                        </div>

                        <select
                          value={classFilter}
                          onChange={(e) => setClassFilter(e.target.value)}
                          aria-label="Filter berdasarkan kelas"
                          className="px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                        >
                          <option value="ALL">Semua Kelas</option>
                          {classOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>

                        <select
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | GraduationStatus)}
                          aria-label="Filter berdasarkan status kelulusan"
                          className="px-3 py-2 text-xs sm:text-sm rounded-xl theme-input"
                        >
                          <option value="ALL">Semua Status</option>
                          <option value="LULUS">LULUS</option>
                          <option value="TIDAK LULUS">TIDAK LULUS</option>
                          <option value="DITUNDA">DITUNDA</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={openAddStudent}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl theme-accent-btn whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Tambah Siswa
                      </button>
                    </div>

                    {filteredStudents.length === 0 ? (
                      <div className="p-12 text-center">
                        <p className="text-sm font-medium theme-text">Belum ada data siswa yang ditampilkan.</p>
                        <p className="text-xs theme-muted mt-1">
                          Tambahkan siswa secara manual atau buka sub-menu Impor Massal (CSV / XLSX).
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead>
                            <tr className="border-b theme-border theme-surface-muted text-xs font-semibold theme-text-secondary">
                              <th className="py-3 px-4">NISN / NIS</th>
                              <th className="py-3 px-4">Nama Lengkap</th>
                              <th className="py-3 px-4">Kelas</th>
                              <th className="py-3 px-4">Tgl Lahir / Token</th>
                              <th className="py-3 px-4 text-right">Nilai</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4 text-right">Aksi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {filteredStudents.map((st) => (
                              <tr key={st.studentId} className="hover:opacity-95">
                                <td className="py-3 px-4 font-mono text-xs tabular-nums">
                                  <div className="font-semibold theme-text">{st.nisn}</div>
                                  {st.nis && <div className="theme-muted">{st.nis}</div>}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-8 h-10 rounded-md overflow-hidden theme-surface-muted border theme-border flex items-center justify-center shrink-0">
                                      {st.photoUrl ? (
                                        <img
                                          src={st.photoUrl}
                                          alt={`Foto ${st.name}`}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <User className="w-3.5 h-3.5 theme-muted" aria-hidden="true" />
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="font-medium theme-text truncate">{st.name}</div>
                                      {st.sklNumber && (
                                        <div className="font-mono text-[11px] theme-muted truncate">
                                          {st.sklNumber}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-xs theme-text-secondary">
                                  <div>{st.className}</div>
                                  {st.major && <div className="theme-muted">{st.major}</div>}
                                </td>
                                <td className="py-3 px-4 font-mono text-xs tabular-nums theme-text-secondary">
                                  <div>{st.birthDate}</div>
                                  {st.examToken && <div className="theme-muted">{st.examToken}</div>}
                                </td>
                                <td className="py-3 px-4 font-mono text-xs tabular-nums text-right theme-text">
                                  {st.averageScore !== null ? st.averageScore.toFixed(1) : '-'}
                                </td>
                                <td className="py-3 px-4 text-xs font-semibold">
                                  <span
                                    className={
                                      st.status === 'LULUS'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : st.status === 'TIDAK LULUS'
                                          ? 'text-red-600 dark:text-red-400'
                                          : 'text-amber-600 dark:text-amber-400'
                                    }
                                  >
                                    {st.status}
                                  </span>
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setPreviewStudent(st)}
                                      aria-label={`Pratinjau SKL ${st.name}`}
                                      title="Pratinjau & Unduh PDF A4 (html2canvas)"
                                      className="p-1.5 theme-text-secondary hover:theme-accent-text rounded-lg"
                                    >
                                      <Eye className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void downloadStudentSklPdf(school, st)}
                                      aria-label={`Unduh cepat SKL PDF ${st.name}`}
                                      title="Unduh Cepat SKL PDF"
                                      className="p-1.5 theme-text-secondary hover:theme-accent-text rounded-lg"
                                    >
                                      <Download className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditStudent(st)}
                                      aria-label={`Edit data ${st.name}`}
                                      title="Edit Siswa"
                                      className="p-1.5 theme-text-secondary hover:theme-text rounded-lg"
                                    >
                                      <Pencil className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteStudent(st)}
                                      aria-label={`Hapus data ${st.name}`}
                                      title="Hapus Siswa"
                                      className="p-1.5 theme-muted hover:text-red-600 rounded-lg"
                                    >
                                      <Trash2 className="w-4 h-4" />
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

                {/* 2B. MANAJEMEN SISWA -> IMPOR MASSAL & GOOGLE SHEETS */}
                {activeSection === 'students-import' && (
                  <div className="space-y-5">
                    {/* Google Sheets Direct OAuth Integration */}
                    <div
                      data-testid="google-sheets-integration-panel"
                      className="theme-surface border theme-border rounded-2xl p-6 space-y-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b theme-border">
                        <div>
                          <h2 className="font-editorial text-xl font-semibold theme-text">
                            Integrasi Langsung Google Sheets
                          </h2>
                          <p className="text-sm theme-text-secondary mt-1">
                            Hubungkan akun Google Anda untuk mengimpor data siswa langsung dari Google Sheets atau menyinkronkan data siswa ke Spreadsheet sekolah.
                          </p>
                        </div>
                        {googleUser ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                              Terhubung: {googleUser.email}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDisconnectGoogleWorkspace()}
                              disabled={googleBusy}
                              className="px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface-muted border theme-border theme-text-secondary hover:theme-text"
                            >
                              Putuskan
                            </button>
                          </div>
                        ) : (
                          <GoogleSignInButton
                            onClick={() => void handleConnectGoogleWorkspace()}
                            disabled={googleBusy}
                            label="Masuk dengan Google (Sheets & Drive)"
                          />
                        )}
                      </div>

                      <div className="space-y-4">
                        {googleUser && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-semibold theme-text-secondary">
                                Pilih Spreadsheet dari Google Drive Anda
                              </label>
                              <button
                                type="button"
                                onClick={() => void handleRefreshUserSpreadsheets()}
                                disabled={googleBusy}
                                className="inline-flex items-center gap-1 text-xs font-semibold theme-accent-text hover:underline"
                              >
                                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                Muat Ulang Daftar
                              </button>
                            </div>
                            {userSpreadsheets.length > 0 && (
                              <select
                                value={sheetUrlOrId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSheetUrlOrId(val);
                                  if (val) void handleInspectSpreadsheet(val);
                                }}
                                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                              >
                                <option value="">— Pilih salah satu Google Spreadsheet —</option>
                                {userSpreadsheets.map((sp) => (
                                  <option key={sp.id} value={sp.id}>
                                    {sp.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        )}

                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <input
                            type="text"
                            value={sheetUrlOrId}
                            onChange={(e) => setSheetUrlOrId(e.target.value)}
                            placeholder="Atau tempel tautan / ID Google Spreadsheet (https://docs.google.com/spreadsheets/d/...)"
                            data-testid="google-sheet-url-input"
                            className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm font-mono rounded-xl theme-input"
                          />
                          <button
                            type="button"
                            disabled={googleBusy || !sheetUrlOrId.trim()}
                            onClick={() => void handleInspectSpreadsheet()}
                            data-testid="inspect-google-sheet-btn"
                            className="px-4 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-50 whitespace-nowrap"
                          >
                            {googleBusy ? 'Memuat...' : 'Baca Tab Sheet'}
                          </button>
                        </div>

                        {sheetMeta && (
                          <div className="p-4 rounded-xl theme-surface-muted border theme-border space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-semibold theme-text">{sheetMeta.title}</p>
                                <p className="text-[11px] font-mono theme-muted">
                                  ID: {sheetMeta.spreadsheetId}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <label htmlFor="sheet-tab-select" className="text-xs theme-text-secondary">
                                  Tab Sheet:
                                </label>
                                <select
                                  id="sheet-tab-select"
                                  value={selectedSheetTab}
                                  onChange={(e) => setSelectedSheetTab(e.target.value)}
                                  className="px-3 py-1.5 text-xs rounded-lg theme-input"
                                >
                                  {sheetMeta.sheets.map((tab) => (
                                    <option key={tab.sheetId} value={tab.title}>
                                      {tab.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5 pt-1">
                              <button
                                type="button"
                                disabled={googleBusy || !selectedSheetTab}
                                onClick={() => void handleImportFromGoogleSheet()}
                                data-testid="import-from-google-sheet-btn"
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                Impor Siswa dari Google Sheets
                              </button>
                              <button
                                type="button"
                                disabled={googleBusy || !selectedSheetTab || students.length === 0}
                                onClick={() => setSheetWriteConfirmOpen(true)}
                                data-testid="export-to-google-sheet-btn"
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl theme-surface border theme-border theme-text disabled:opacity-50"
                              >
                                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                                Ekspor {students.length} Siswa ke Google Sheets
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Local CSV / XLSX Upload */}
                    <div className="theme-surface border theme-border rounded-2xl p-6 space-y-5">
                      <div>
                        <h2 className="font-editorial text-xl font-semibold theme-text">
                          Impor Massal Berkas Excel / CSV
                        </h2>
                        <p className="text-sm theme-text-secondary mt-1">
                          Unggah daftar siswa dari Microsoft Excel (.xlsx) atau CSV. Data yang diimpor langsung tersimpan dan tersinkronisasi otomatis.
                        </p>
                      </div>

                      <div className="p-6 rounded-2xl theme-surface-muted border border-dashed theme-border-strong text-center space-y-3">
                        <Upload className="w-8 h-8 theme-accent-text mx-auto" aria-hidden="true" />
                        <p className="text-sm font-medium theme-text">
                          Pilih berkas Excel (.xlsx / .xls) atau CSV (.csv)
                        </p>
                        <p className="text-xs theme-muted max-w-md mx-auto">
                          Kolom wajib: nisn, nama_lengkap, kelas, tanggal_lahir (YYYY-MM-DD atau DD/MM/YYYY), dan status_kelulusan (LULUS / TIDAK LULUS / DITUNDA).
                        </p>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          onChange={handleImportFile}
                          className="hidden"
                          id="import-student-file"
                        />
                        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                          <button
                            type="button"
                            disabled={importingFile}
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                          >
                            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                            {importingFile ? 'Memproses Impor...' : 'Pilih Berkas CSV / XLSX'}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadStudentImportTemplateXlsx(school.schoolId)}
                            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium theme-text theme-surface border theme-border rounded-xl"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            Unduh Template Excel
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2C. MANAJEMEN SISWA -> SINKRON FOTO SISWA VIA GOOGLE DRIVE (BERDASARKAN NISN) */}
                {activeSection === 'students-drive-photos' && (
                  <div data-testid="drive-photo-sync-panel" className="space-y-5">
                    <form
                      onSubmit={handleSyncDrivePhotos}
                      className="theme-surface border theme-border rounded-2xl p-6 space-y-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b theme-border">
                        <div className="flex items-start gap-3">
                          <span className="w-10 h-10 rounded-xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text shrink-0">
                            <FolderSync className="w-5 h-5" aria-hidden="true" />
                          </span>
                          <div>
                            <h2 className="font-editorial text-xl font-semibold theme-text">
                              Hubungkan Folder Foto Siswa Google Drive (NISN)
                            </h2>
                            <p className="text-xs sm:text-sm theme-text-secondary mt-1">
                              Simpan seluruh foto siswa di satu folder Google Drive dengan penamaan file sesuai <strong>NISN</strong> (misalnya <code className="font-mono">0081234567.jpg</code> atau <code className="font-mono">0081234567_NamaSiswa.png</code>). Aplikasi otomatis mencocokkan setiap foto ke data siswa berdasarkan NISN.
                            </p>
                          </div>
                        </div>
                        {!googleUser && (
                          <GoogleSignInButton
                            onClick={() => void handleConnectGoogleWorkspace()}
                            disabled={googleBusy}
                            label="Hubungkan Google Drive"
                            className="py-1.5 px-3 text-xs"
                          />
                        )}
                      </div>

                      <div className="space-y-2">
                        <label
                          htmlFor="drive-folder-url"
                          className="block text-xs font-semibold theme-text-secondary"
                        >
                          Link Folder Google Drive Foto Siswa
                        </label>
                        <input
                          id="drive-folder-url"
                          type="url"
                          value={driveFolderUrl}
                          onChange={(e) => setDriveFolderUrl(e.target.value)}
                          placeholder="https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz"
                          className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl theme-input"
                        />
                        <p className="text-[11px] theme-muted">
                          Pastikan izin berbagi folder Google Drive diatur ke <strong>&ldquo;Siapa saja yang memiliki link (Pelihat)&rdquo;</strong> atau hubungkan akun Google Anda di atas.
                        </p>
                      </div>

                      <details className="rounded-xl theme-surface-muted border theme-border p-4">
                        <summary className="text-xs font-semibold theme-text cursor-pointer select-none">
                          Opsi Tambahan: Pemetaan Langsung Daftar Link File Drive (NISN | Link File)
                        </summary>
                        <div className="mt-3 space-y-2">
                          <p className="text-[11px] theme-muted">
                            Gunakan opsi ini jika folder Drive bersifat terbatas atau berjalan dalam mode statis tanpa server. Tulis satu siswa per baris dengan format <code className="font-mono">NISN | https://drive.google.com/file/d/FILE_ID/view</code>.
                          </p>
                          <textarea
                            id="drive-manual-mapping"
                            rows={4}
                            value={driveManualMapping}
                            onChange={(e) => setDriveManualMapping(e.target.value)}
                            placeholder={'0081234567 | https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view\n0081234568 | https://drive.google.com/file/d/2XyZaBcDeFgHiJkLm/view'}
                            className="w-full px-3 py-2 text-xs font-mono rounded-xl theme-input"
                          />
                        </div>
                      </details>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-xs theme-muted tabular-nums">
                          Foto terpasang saat ini:{' '}
                          <strong className="theme-text">
                            {students.filter((s) => Boolean(s.photoUrl)).length} / {students.length} siswa
                          </strong>
                        </span>
                        <button
                          type="submit"
                          disabled={syncingDrivePhotos}
                          data-testid="sync-drive-photos-btn"
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                        >
                          <FolderSync className="w-4 h-4" aria-hidden="true" />
                          {syncingDrivePhotos
                            ? 'Membaca Folder & Mencocokkan NISN...'
                            : 'Hubungkan & Cocokkan Foto via NISN'}
                        </button>
                      </div>
                    </form>

                    {driveSyncSummary && (
                      <div className="theme-surface border theme-border rounded-2xl p-5 space-y-2">
                        <p className="text-sm font-semibold theme-text">{driveSyncSummary.message}</p>
                        <p className="text-xs theme-text-secondary tabular-nums">
                          Total berkas terbaca: {driveSyncSummary.totalDriveFiles} · Cocok dengan NISN:{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {driveSyncSummary.matchedCount}
                          </strong>
                        </p>
                        {driveSyncSummary.unmatchedFiles.length > 0 && (
                          <p className="text-xs theme-muted">
                            Berkas belum cocok dengan NISN terdaftar:{' '}
                            <span className="font-mono">
                              {driveSyncSummary.unmatchedFiles.slice(0, 12).join(', ')}
                              {driveSyncSummary.unmatchedFiles.length > 12 ? '...' : ''}
                            </span>
                          </p>
                        )}
                      </div>
                    )}

                    {/* Preview Status Foto Siswa */}
                    <div className="theme-surface border theme-border rounded-2xl p-5 space-y-4">
                      <h3 className="font-editorial text-base font-semibold theme-text">
                        Status Foto Siswa Terdaftar
                      </h3>
                      {students.length === 0 ? (
                        <p className="text-xs theme-muted">
                          Tambahkan atau impor data siswa terlebih dahulu agar foto dapat dicocokkan berdasarkan NISN.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                          {students.slice(0, 24).map((st) => (
                            <div
                              key={st.studentId}
                              className="p-3 rounded-xl theme-surface-muted border theme-border flex items-center gap-3"
                            >
                              <div className="w-10 h-12 rounded-lg overflow-hidden theme-surface border theme-border flex items-center justify-center shrink-0">
                                {st.photoUrl ? (
                                  <img
                                    src={st.photoUrl}
                                    alt={`Foto ${st.name}`}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <User className="w-4 h-4 theme-muted" aria-hidden="true" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold theme-text truncate">{st.name}</p>
                                <p className="text-[11px] font-mono theme-muted tabular-nums">
                                  NISN: {st.nisn}
                                </p>
                                <p
                                  className={`text-[10px] font-semibold mt-0.5 ${
                                    st.photoUrl
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'theme-muted'
                                  }`}
                                >
                                  {st.photoUrl ? 'Foto Terhubung' : 'Belum Ada Foto'}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 3A. PENGATURAN -> JADWAL RILIS & VERIFIKASI */}
                {activeSection === 'settings-release' && (
                  <form
                    onSubmit={handleSaveSettings}
                    data-testid="settings-release-form"
                    className="theme-surface border theme-border rounded-2xl p-6 space-y-5"
                  >
                    <div className="pb-3 border-b theme-border">
                      <h2 className="font-editorial text-xl font-semibold theme-text">
                        Jadwal Rilis & Metode Verifikasi Siswa
                      </h2>
                      <p className="text-xs theme-muted mt-1">
                        Setiap perubahan otomatis tersimpan dan disinkronkan ke portal kelulusan siswa tanpa perlu koneksi atau sinkronisasi manual.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="set-release" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Tanggal & Jam Rilis
                        </label>
                        <input
                          id="set-release"
                          type="datetime-local"
                          value={settingsForm.releaseAt}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, releaseAt: e.target.value }))}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                        />
                      </div>
                      <div>
                        <label htmlFor="set-tz" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Zona Waktu
                        </label>
                        <select
                          id="set-tz"
                          value={settingsForm.timezone}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, timezone: e.target.value as TimezoneCode }))}
                          className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                        >
                          <option value="WIB">WIB (UTC+7)</option>
                          <option value="WITA">WITA (UTC+8)</option>
                          <option value="WIT">WIT (UTC+9)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="set-login-method" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Metode Verifikasi Siswa
                        </label>
                        <select
                          id="set-login-method"
                          value={settingsForm.loginMethod}
                          onChange={(e) =>
                            setSettingsForm((p) => ({ ...p, loginMethod: e.target.value as LoginMethod }))
                          }
                          className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                        >
                          <option value="dob">NISN/NIS + Tanggal Lahir</option>
                          <option value="token">NISN/NIS + Token Ujian</option>
                          <option value="both">Keduanya (Siswa Pilih)</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <button
                        type="button"
                        onClick={handleToggleLock}
                        disabled={savingSettings}
                        className="px-4 py-2.5 text-xs font-semibold rounded-xl theme-surface-muted border theme-border theme-text"
                      >
                        {releaseState?.canAccess ? 'Kunci Pengumuman' : 'Buka Pengumuman Sekarang'}
                      </button>
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-5 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                      >
                        {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Jadwal'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 3A-2. PENGATURAN -> DESAIN KOP SURAT & ISI SKL DENGAN PRATINJAU */}
                {activeSection === 'settings-skl-design' && (
                  <SklTemplateEditor
                    school={school}
                    sampleStudent={students[0] || null}
                    saving={savingSettings}
                    onSave={handleSaveSklConfig}
                    onUploadRegionalLogo={(file) => uploadSchoolAssetFile('regionalLogo', file)}
                    onRemoveRegionalLogo={() => removeSchoolAssetField('regionalLogoUrl')}
                    onUploadSchoolLogo={(file) => uploadSchoolAssetFile('logo', file)}
                    onUpdateSklMode={handleUpdateSklMode}
                    onSyncDriveSkls={handleSyncDriveSkls}
                    syncingDriveSkls={syncingDriveSkls}
                    driveSklResult={driveSklResult}
                    linkedDriveSklCount={students.filter((s) => Boolean(s.sklDriveUrl)).length}
                    totalStudentsCount={students.length}
                    googleConnectedEmail={googleUser?.email || null}
                    onGoogleSignIn={handleConnectGoogleWorkspace}
                  />
                )}

                {/* 3B. PENGATURAN -> LOGO, TANDA TANGAN & CAP SEKOLAH */}
                {activeSection === 'settings-letterhead' && (
                  <form
                    onSubmit={handleSaveSettings}
                    data-testid="settings-letterhead-form"
                    className="theme-surface border theme-border rounded-2xl p-6 space-y-5"
                  >
                    <h2 className="font-editorial text-xl font-semibold theme-text pb-3 border-b theme-border">
                      Kop Surat SKL, Logo, Tanda Tangan & Cap Sekolah
                    </h2>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="set-kop-title" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Judul Instansi Kop Surat
                        </label>
                        <input
                          id="set-kop-title"
                          type="text"
                          value={settingsForm.letterHeaderTitle}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, letterHeaderTitle: e.target.value }))}
                          className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                        />
                      </div>
                      <div>
                        <label htmlFor="set-kop-sub" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Subjudul / Alamat Kop Surat
                        </label>
                        <input
                          id="set-kop-sub"
                          type="text"
                          value={settingsForm.letterHeaderSubtitle}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, letterHeaderSubtitle: e.target.value }))}
                          className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                        />
                      </div>
                      <div>
                        <label htmlFor="set-principal" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Nama Kepala Sekolah / Pengesah
                        </label>
                        <input
                          id="set-principal"
                          type="text"
                          value={settingsForm.principalName}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, principalName: e.target.value }))}
                          className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                        />
                      </div>
                      <div>
                        <label htmlFor="set-nip" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          NIP Kepala Sekolah
                        </label>
                        <input
                          id="set-nip"
                          type="text"
                          value={settingsForm.principalNip}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, principalNip: e.target.value }))}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label htmlFor="set-prefix" className="block text-xs font-medium theme-text-secondary mb-1.5">
                          Prefix Nomor SKL Default
                        </label>
                        <input
                          id="set-prefix"
                          type="text"
                          value={settingsForm.letterNumberPrefix}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, letterNumberPrefix: e.target.value }))}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                        />
                      </div>
                    </div>

                    {/* Dual Logo Bars: Left = Logo Provinsi/Kabupaten, Right = Logo Sekolah */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Bilah Logo Provinsi/Kabupaten (Kiri Kop Surat) */}
                      <div
                        data-testid="upload-regional-logo-bar"
                        className="p-4 rounded-xl theme-surface-muted border theme-border space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold theme-text">
                            <Landmark className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                            <span>Logo Provinsi / Kabupaten (Kiri Kop)</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              ref={regionalLogoInputRef}
                              id="set-regional-logo-file"
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => void handleSchoolAssetUpload('regionalLogo', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={uploadingAsset === 'regionalLogo'}
                              onClick={() => regionalLogoInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text"
                            >
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                              {uploadingAsset === 'regionalLogo' ? 'Memproses...' : 'Pilih Logo Daerah'}
                            </button>
                            {settingsForm.regionalLogoUrl && (
                              <button
                                type="button"
                                onClick={() => void removeSchoolAssetField('regionalLogoUrl')}
                                className="px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>
                        {settingsForm.regionalLogoUrl ? (
                          <div className="p-2.5 bg-white rounded-lg border border-slate-200 inline-flex items-center gap-3">
                            <img
                              src={settingsForm.regionalLogoUrl}
                              alt="Pratinjau logo provinsi/kabupaten"
                              className="h-14 w-14 object-contain"
                            />
                            <span className="text-[11px] text-slate-600">Tampil di sisi KIRI Kop Surat SKL</span>
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg border border-dashed theme-border text-[11px] theme-muted text-center">
                            Belum ada logo provinsi/kabupaten diunggah
                          </div>
                        )}
                      </div>

                      {/* Bilah Logo Sekolah (Kanan Kop Surat & Portal Siswa) */}
                      <div
                        data-testid="upload-logo-bar"
                        className="p-4 rounded-xl theme-surface-muted border theme-border space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold theme-text">
                            <ImagePlus className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                            <span>Logo Sekolah (Kanan Kop &amp; Portal)</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              ref={logoInputRef}
                              id="set-logo-file"
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => void handleSchoolAssetUpload('logo', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={uploadingAsset === 'logo'}
                              onClick={() => logoInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text"
                            >
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                              {uploadingAsset === 'logo' ? 'Memproses...' : 'Pilih Logo Sekolah'}
                            </button>
                            {settingsForm.logoUrl && (
                              <button
                                type="button"
                                onClick={() => void removeSchoolAssetField('logoUrl')}
                                className="px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>
                        {settingsForm.logoUrl ? (
                          <div className="p-2.5 bg-white rounded-lg border border-slate-200 inline-flex items-center gap-3">
                            <img
                              src={settingsForm.logoUrl}
                              alt="Pratinjau logo sekolah"
                              className="h-14 w-14 object-contain"
                            />
                            <span className="text-[11px] text-slate-600">Tampil di Portal Siswa &amp; sisi KANAN Kop SKL</span>
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg border border-dashed theme-border text-[11px] theme-muted text-center">
                            Belum ada logo sekolah diunggah
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Two Distinct Bars: Principal Signature vs School Stamp */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Bilah 1: Tanda Tangan Kepala Sekolah */}
                      <div
                        data-testid="upload-signature-bar"
                        className="p-4 rounded-xl theme-surface-muted border theme-border flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center gap-2 text-xs font-semibold theme-text">
                            <PenTool className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                            <span>Tanda Tangan Kepala Sekolah</span>
                          </div>
                          <p className="text-[11px] theme-muted leading-relaxed">
                            Unggah gambar tanda tangan (disarankan PNG transparan) dari perangkat Anda untuk disematkan pada SKL A4 & F4.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              ref={sigInputRef}
                              id="set-signature-file"
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => void handleSchoolAssetUpload('signature', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={uploadingAsset === 'signature'}
                              onClick={() => sigInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text"
                            >
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                              {uploadingAsset === 'signature' ? 'Memproses...' : 'Unggah TTD (PNG/JPG)'}
                            </button>
                            {settingsForm.principalSignatureUrl && (
                              <button
                                type="button"
                                onClick={() => void removeSchoolAssetField('principalSignatureUrl')}
                                className="px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>

                        {settingsForm.principalSignatureUrl ? (
                          <div className="p-3 bg-white rounded-lg border border-slate-200 inline-flex items-center justify-center">
                            <img
                              src={settingsForm.principalSignatureUrl}
                              alt="Pratinjau tanda tangan kepala sekolah"
                              className="h-16 max-w-[200px] object-contain"
                            />
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg border border-dashed theme-border text-[11px] theme-muted text-center">
                            Belum ada tanda tangan diunggah
                          </div>
                        )}
                      </div>

                      {/* Bilah 2: Cap / Stempel Sekolah */}
                      <div
                        data-testid="upload-stamp-bar"
                        className="p-4 rounded-xl theme-surface-muted border theme-border flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center gap-2 text-xs font-semibold theme-text">
                            <Stamp className="w-4 h-4 theme-accent-text" aria-hidden="true" />
                            <span>Cap / Stempel Sekolah</span>
                          </div>
                          <p className="text-[11px] theme-muted leading-relaxed">
                            Unggah gambar cap/stempel resmi sekolah (PNG transparan) pada bilah terpisah ini agar tampil berdampingan dengan TTD pada SKL.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              ref={stampInputRef}
                              id="set-stamp-file"
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => void handleSchoolAssetUpload('stamp', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={uploadingAsset === 'stamp'}
                              onClick={() => stampInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text"
                            >
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                              {uploadingAsset === 'stamp' ? 'Memproses...' : 'Unggah Cap (PNG/JPG)'}
                            </button>
                            {settingsForm.schoolStampUrl && (
                              <button
                                type="button"
                                onClick={() => void removeSchoolAssetField('schoolStampUrl')}
                                className="px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>

                        {settingsForm.schoolStampUrl ? (
                          <div className="p-3 bg-white rounded-lg border border-slate-200 inline-flex items-center justify-center">
                            <img
                              src={settingsForm.schoolStampUrl}
                              alt="Pratinjau cap sekolah"
                              className="h-16 w-16 object-contain"
                            />
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg border border-dashed theme-border text-[11px] theme-muted text-center">
                            Belum ada cap sekolah diunggah
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-5 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                      >
                        {savingSettings ? 'Menyimpan...' : 'Simpan Kop, Logo, TTD & Cap'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 3C. PENGATURAN -> PESAN STATUS KELULUSAN */}
                {activeSection === 'settings-messages' && (
                  <form onSubmit={handleSaveSettings} className="theme-surface border theme-border rounded-2xl p-6 space-y-4">
                    <h2 className="font-editorial text-xl font-semibold theme-text pb-3 border-b theme-border">
                      Pesan Resmi Status Kelulusan
                    </h2>
                    <div>
                      <label htmlFor="set-pass-msg" className="block text-xs font-medium theme-text-secondary mb-1.5">
                        Pesan untuk Siswa LULUS
                      </label>
                      <textarea
                        id="set-pass-msg"
                        rows={3}
                        value={settingsForm.passMessage}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, passMessage: e.target.value }))}
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-fail-msg" className="block text-xs font-medium theme-text-secondary mb-1.5">
                        Pesan untuk Siswa TIDAK LULUS
                      </label>
                      <textarea
                        id="set-fail-msg"
                        rows={3}
                        value={settingsForm.failMessage}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, failMessage: e.target.value }))}
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-pend-msg" className="block text-xs font-medium theme-text-secondary mb-1.5">
                        Pesan untuk Siswa DITUNDA
                      </label>
                      <textarea
                        id="set-pend-msg"
                        rows={3}
                        value={settingsForm.pendingMessage}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, pendingMessage: e.target.value }))}
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-5 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                      >
                        {savingSettings ? 'Menyimpan...' : 'Simpan Pesan Kelulusan'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 3D. PENGATURAN -> TEMA, FONT & ANIMASI */}
                {activeSection === 'settings-theme' && (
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

                {/* 4A. LAPORAN -> EKSPOR REKAP PDF & EXCEL */}
                {activeSection === 'reports-export' && (
                  <div className="theme-surface border theme-border rounded-2xl p-6 space-y-5">
                    <div>
                      <h2 className="font-editorial text-xl font-semibold theme-text">
                        Ekspor Laporan Kelulusan Resmi
                      </h2>
                      <p className="text-sm theme-text-secondary mt-1">
                        Unduh rekapitulasi kelulusan lengkap berformat PDF A4 Portrait atau cadangan Excel (.xlsx) untuk arsip sekolah.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="p-5 rounded-2xl theme-surface-muted border theme-border flex flex-col justify-between gap-4">
                        <div>
                          <FileText className="w-6 h-6 theme-accent-text" aria-hidden="true" />
                          <h3 className="font-editorial text-base font-semibold theme-text mt-3">
                            Rekapitulasi Kelulusan PDF A4
                          </h3>
                          <p className="text-xs theme-text-secondary mt-1">
                            Tabel resmi daftar seluruh siswa beserta statistik lulus, tidak lulus, dan ditunda siap cetak.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadSchoolRecapPdf(school, students)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl theme-accent-btn"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          Unduh Rekap PDF A4
                        </button>
                      </div>

                      <div className="p-5 rounded-2xl theme-surface-muted border theme-border flex flex-col justify-between gap-4">
                        <div>
                          <FileSpreadsheet className="w-6 h-6 theme-accent-text" aria-hidden="true" />
                          <h3 className="font-editorial text-base font-semibold theme-text mt-3">
                            Ekspor Master Excel (.xlsx)
                          </h3>
                          <p className="text-xs theme-text-secondary mt-1">
                            Format tabel lengkap (NISN, kelas, nilai, nomor SKL, catatan) kompatibel dengan Google Spreadsheet.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => exportStudentsToXlsx(school, students)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl theme-surface border theme-border theme-text"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          Unduh Berkas Excel (.xlsx)
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 4B. LAPORAN -> RIWAYAT SINKRONISASI OTOMATIS (READ-ONLY, NO MANUAL SYNC BUTTONS) */}
                {activeSection === 'reports-logs' && (
                  <div className="theme-surface border theme-border rounded-2xl overflow-hidden">
                    <div className="px-6 py-4 border-b theme-border">
                      <h2 className="font-editorial text-xl font-semibold theme-text">
                        Riwayat Sinkronisasi Otomatis
                      </h2>
                      <p className="text-xs theme-text-secondary mt-1">
                        Seluruh perubahan data siswa dan pengaturan sekolah disimpan serta disinkronkan secara otomatis tanpa tindakan manual atau login ulang.
                      </p>
                    </div>
                    {syncLogs.length === 0 ? (
                      <div className="p-8 text-sm theme-muted">Belum ada catatan aktivitas sinkronisasi otomatis.</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs sm:text-sm">
                          <thead>
                            <tr className="theme-surface-muted border-b theme-border text-xs theme-text-secondary">
                              <th className="py-3 px-4">Waktu</th>
                              <th className="py-3 px-4">Proses</th>
                              <th className="py-3 px-4 text-right">Jumlah</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4">Keterangan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {syncLogs.map((log) => (
                              <tr key={log.logId}>
                                <td className="py-3 px-4 font-mono text-xs tabular-nums theme-muted whitespace-nowrap">
                                  {new Date(log.createdAt).toLocaleString('id-ID')}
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
                                    {log.status === 'success' ? 'Otomatis Tersimpan' : 'Tertunda'}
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
              </>
            )}
          </section>
        </div>

        {/* Add / Edit Student Modal */}
        {modalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-modal-title"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-2xl w-full p-6 my-8 shadow-2xl">
              <div className="flex items-center justify-between pb-3 border-b theme-border">
                <h2 id="student-modal-title" className="font-editorial text-lg font-semibold theme-text">
                  {editingId ? 'Edit Data Siswa' : 'Tambah Data Siswa Baru'}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Tutup formulir siswa"
                  className="p-1.5 rounded-lg theme-surface-muted theme-text-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveStudent} className="mt-4 space-y-4">
                {/* Upload Foto Siswa untuk Pengumuman Kelulusan */}
                <div className="p-3.5 rounded-xl theme-surface-muted border theme-border flex flex-col sm:flex-row items-center gap-4">
                  <div className="w-16 h-20 rounded-xl overflow-hidden theme-surface border theme-border flex items-center justify-center shrink-0">
                    {studentForm.photoUrl ? (
                      <img
                        src={studentForm.photoUrl}
                        alt="Pratinjau foto siswa"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User className="w-7 h-7 theme-muted" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <p className="text-xs font-semibold theme-text">
                      Foto Resmi Siswa (Tampil di Pengumuman & SKL)
                    </p>
                    <p className="text-[11px] theme-muted mt-0.5">
                      Rasio 3:4 disarankan (JPG/PNG/WebP). Diambil langsung dari perangkat Anda.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={studentPhotoInputRef}
                      id="st-photo-file"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleStudentPhotoUpload(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingPhoto}
                      onClick={() => studentPhotoInputRef.current?.click()}
                      data-testid="upload-student-photo-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg theme-surface border theme-border theme-text"
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      {uploadingPhoto
                        ? 'Memproses...'
                        : studentForm.photoUrl
                          ? 'Ganti Foto'
                          : 'Unggah Foto'}
                    </button>
                    {studentForm.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setStudentForm((p) => ({ ...p, photoUrl: '' }))}
                        className="px-2 py-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="st-nisn" className="block text-xs font-medium theme-text-secondary mb-1">
                      NISN *
                    </label>
                    <input
                      id="st-nisn"
                      type="text"
                      value={studentForm.nisn}
                      onChange={(e) => setStudentForm((p) => ({ ...p, nisn: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="st-nis" className="block text-xs font-medium theme-text-secondary mb-1">
                      NIS (Opsional)
                    </label>
                    <input
                      id="st-nis"
                      type="text"
                      value={studentForm.nis}
                      onChange={(e) => setStudentForm((p) => ({ ...p, nis: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="st-name" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nama Lengkap Siswa *
                    </label>
                    <input
                      id="st-name"
                      type="text"
                      value={studentForm.name}
                      onChange={(e) => setStudentForm((p) => ({ ...p, name: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="st-class" className="block text-xs font-medium theme-text-secondary mb-1">
                      Kelas / Rombel *
                    </label>
                    <input
                      id="st-class"
                      type="text"
                      value={studentForm.className}
                      onChange={(e) => setStudentForm((p) => ({ ...p, className: e.target.value }))}
                      placeholder="XII MIPA 1"
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="st-major" className="block text-xs font-medium theme-text-secondary mb-1">
                      Jurusan / Peminatan
                    </label>
                    <input
                      id="st-major"
                      type="text"
                      value={studentForm.major}
                      onChange={(e) => setStudentForm((p) => ({ ...p, major: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-bplace" className="block text-xs font-medium theme-text-secondary mb-1">
                      Tempat Lahir
                    </label>
                    <input
                      id="st-bplace"
                      type="text"
                      value={studentForm.birthPlace}
                      onChange={(e) => setStudentForm((p) => ({ ...p, birthPlace: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-bdate" className="block text-xs font-medium theme-text-secondary mb-1">
                      Tanggal Lahir *
                    </label>
                    <input
                      id="st-bdate"
                      type="date"
                      value={studentForm.birthDate}
                      onChange={(e) => setStudentForm((p) => ({ ...p, birthDate: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="st-status" className="block text-xs font-medium theme-text-secondary mb-1">
                      Status Kelulusan *
                    </label>
                    <select
                      id="st-status"
                      value={studentForm.status}
                      onChange={(e) =>
                        setStudentForm((p) => ({ ...p, status: e.target.value as GraduationStatus }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    >
                      <option value="LULUS">LULUS</option>
                      <option value="TIDAK LULUS">TIDAK LULUS</option>
                      <option value="DITUNDA">DITUNDA</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="st-score" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nilai Rata-Rata (0–100)
                    </label>
                    <input
                      id="st-score"
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      value={studentForm.averageScore}
                      onChange={(e) => setStudentForm((p) => ({ ...p, averageScore: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-token" className="block text-xs font-medium theme-text-secondary mb-1">
                      Token / Password Ujian
                    </label>
                    <input
                      id="st-token"
                      type="text"
                      value={studentForm.examToken}
                      onChange={(e) => setStudentForm((p) => ({ ...p, examToken: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="st-skl" className="block text-xs font-medium theme-text-secondary mb-1">
                      Nomor SKL
                    </label>
                    <input
                      id="st-skl"
                      type="text"
                      value={studentForm.sklNumber}
                      onChange={(e) => setStudentForm((p) => ({ ...p, sklNumber: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="st-notes" className="block text-xs font-medium theme-text-secondary mb-1">
                      Catatan Akademik (Opsional)
                    </label>
                    <input
                      id="st-notes"
                      type="text"
                      value={studentForm.notes}
                      onChange={(e) => setStudentForm((p) => ({ ...p, notes: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl theme-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="st-skl-drive" className="block text-xs font-medium theme-text-secondary mb-1">
                      Link SKL PDF Google Drive (Opsional, untuk mode SKL Google Drive)
                    </label>
                    <input
                      id="st-skl-drive"
                      type="url"
                      value={studentForm.sklDriveUrl}
                      onChange={(e) => setStudentForm((p) => ({ ...p, sklDriveUrl: e.target.value }))}
                      placeholder="https://drive.google.com/file/d/.../view"
                      className="w-full px-3 py-2 text-xs sm:text-sm font-mono rounded-xl theme-input"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t theme-border">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium theme-text theme-surface-muted border theme-border rounded-xl"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={savingStudent}
                    className="px-5 py-2 text-xs font-semibold rounded-xl theme-accent-btn disabled:opacity-60"
                  >
                    {savingStudent ? 'Menyimpan...' : 'Simpan Data Siswa'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Mandatory Confirmation Modal before Writing Data to User's Google Sheet */}
        {sheetWriteConfirmOpen && sheetMeta && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sheet-write-confirm-title"
            data-testid="sheet-write-confirm-modal"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="theme-surface border theme-border rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b theme-border">
                <h2 id="sheet-write-confirm-title" className="font-editorial text-lg font-semibold theme-text">
                  Konfirmasi Penulisan ke Google Sheets
                </h2>
                <button
                  type="button"
                  onClick={() => setSheetWriteConfirmOpen(false)}
                  aria-label="Tutup konfirmasi Google Sheets"
                  className="p-1.5 rounded-lg theme-surface-muted theme-text-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm theme-text-secondary leading-relaxed">
                Anda akan menulis <strong>{students.length} data siswa</strong> (ditambah 1 baris header) ke Google Spreadsheet:
              </p>
              <div className="p-3.5 rounded-xl theme-surface-muted border theme-border text-xs space-y-1">
                <p>
                  <span className="theme-muted">Spreadsheet:</span>{' '}
                  <strong className="theme-text">{sheetMeta.title}</strong>
                </p>
                <p>
                  <span className="theme-muted">Tab Sheet:</span>{' '}
                  <strong className="font-mono theme-text">{selectedSheetTab}</strong>
                </p>
                <p className="theme-muted pt-1">
                  Sel mulai dari A1 pada tab tersebut akan diperbarui sesuai data siswa saat ini.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSheetWriteConfirmOpen(false)}
                  className="px-4 py-2 text-xs font-medium theme-text-secondary theme-surface-muted border theme-border rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmWriteToGoogleSheet()}
                  data-testid="confirm-sheet-write-btn"
                  className="px-4 py-2 text-xs font-semibold rounded-xl theme-accent-btn"
                >
                  Ya, Tulis ke Google Sheets
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </RoleGuard>
  );
}
