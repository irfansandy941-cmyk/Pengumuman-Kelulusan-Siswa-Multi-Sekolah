export type Jenjang = 'SD/MI' | 'SMP/MTs' | 'SMA/MA' | 'SMK/MAK';
export type SchoolStatus = 'Pending' | 'Approved' | 'Suspended';
export type TimezoneCode = 'WIB' | 'WITA' | 'WIT';
export type LoginMethod = 'dob' | 'token' | 'both';
export type GraduationStatus = 'LULUS' | 'TIDAK LULUS' | 'DITUNDA';
export type SyncStatus = 'Idle' | 'Synced' | 'Error';
export type SyncDirection = 'pull_from_sheet' | 'push_to_sheet' | 'import_file' | 'manual_sync' | 'auto_sync';
export type SklMode = 'auto' | 'drive';
export type SklFontFamilyId = 'newsreader' | 'times' | 'georgia' | 'jakarta' | 'arial' | 'merriweather';

export interface SklHeaderLine {
  id: string;
  text: string;
  fontSize: number;
  bold: boolean;
  italic?: boolean;
  uppercase?: boolean;
}

export interface SklTemplateConfig {
  headerLines: SklHeaderLine[];
  headerAlign: 'left' | 'center' | 'right';
  logoPosition: 'dual' | 'left' | 'right' | 'top-center' | 'none';
  showRegionalLogo: boolean;
  showSchoolLogo: boolean;
  fontFamily: SklFontFamilyId;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  lineHeight: number;
  documentTitle: string;
  documentTitleSize: number;
  openingText: string;
  decisionIntroText: string;
  closingText: string;
  bodyFontSize: number;
  showAverageScore: boolean;
  showStudentPhoto: boolean;
  showNotes: boolean;
}

export interface SchoolPublic {
  schoolId: string;
  slug: string;
  name: string;
  jenjang: Jenjang;
  npsn: string;
  address: string;
  city: string;
  province: string;
  principalName: string;
  principalNip: string;
  logoUrl: string;
  regionalLogoUrl?: string;
  principalSignatureUrl?: string;
  schoolStampUrl?: string;
  drivePhotoFolderUrl?: string;
  sklMode?: SklMode;
  sklDriveFolderUrl?: string;
  sklConfig?: SklTemplateConfig;
  status: SchoolStatus;
  timezone: TimezoneCode;
  releaseAt: string; // Local school wall-clock ISO without offset, e.g. '2026-05-05T10:00:00'
  isReleaseLocked: boolean;
  loginMethod: LoginMethod;
  letterHeaderTitle: string;
  letterHeaderSubtitle: string;
  letterNumberPrefix: string;
  letterCity: string;
  signerTitle: string;
  passMessage: string;
  failMessage: string;
  pendingMessage: string;
  syncStatus: SyncStatus;
  lastSyncAt: string;
  ownerUid: string;
  createdAt: string;
  updatedAt: string;
}

export type PaperSize = 'A4' | 'F4';

export type AppThemeId =
  | 'executive-navy'
  | 'midnight-slate'
  | 'emerald-scholar'
  | 'royal-obsidian'
  | 'porcelain-cobalt'
  | 'crimson-chancellor'
  | 'nordic-aurora'
  | 'amber-parchment'
  | 'indigo-nocturne'
  | 'graphite-mint';

export type AppFontId =
  | 'editorial'
  | 'modern-geo'
  | 'executive-sans'
  | 'classic-academic'
  | 'diploma-serif'
  | 'urban-minimal'
  | 'scholarly-book'
  | 'editorial-contrast';

export type BgAnimationId =
  | 'aurora-mesh'
  | 'geometric-grid'
  | 'floating-ribbons'
  | 'constellation-dots'
  | 'orbital-rings'
  | 'prism-beams'
  | 'wave-horizon'
  | 'none';

export type UserRole = 'guest' | 'student' | 'school_admin' | 'super_admin';

export interface RoleSession {
  role: UserRole;
  token: string | null;
  schoolId?: string | null;
  schoolSlug?: string | null;
  email?: string | null;
}

export interface SchoolAdminPrivate {
  schoolId: string;
  ownerUid: string;
  adminName: string;
  adminEmail: string;
  adminWhatsapp: string;
  spreadsheetId: string;
  appsScriptUrl: string;
  hasPassword?: boolean;
  updatedAt: string;
}

export interface SchoolWithAdmin extends SchoolPublic {
  admin: SchoolAdminPrivate;
  stats?: SchoolStats;
}

export interface StudentRecord {
  schoolId: string;
  studentId: string;
  nisn: string;
  nis: string;
  name: string;
  className: string;
  major: string;
  birthPlace: string;
  birthDate: string; // YYYY-MM-DD
  examToken: string;
  status: GraduationStatus;
  averageScore: number | null;
  sklNumber: string;
  notes: string;
  photoUrl?: string;
  sklDriveFileId?: string;
  sklDriveUrl?: string;
  updatedAt: string;
}

export interface SyncAuditLog {
  logId: string;
  schoolId: string;
  schoolName: string;
  actorUid: string;
  direction: SyncDirection;
  recordCount: number;
  status: 'success' | 'error';
  message: string;
  createdAt: string;
}

export interface PlatformGlobalConfig {
  defaultAppsScriptUrl: string;
  templateSpreadsheetUrl: string;
  announcementYear: string;
  maintenanceMode: boolean;
  appLogoUrl?: string;
  themeId?: AppThemeId;
  fontId?: AppFontId;
  animationId?: BgAnimationId;
  updatedAt: string;
}

export interface SchoolStats {
  total: number;
  lulus: number;
  tidakLulus: number;
  ditunda: number;
  passRate: number;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export interface ReleaseState {
  canAccess: boolean;
  reason: 'open' | 'locked' | 'countdown' | 'pending' | 'suspended';
  remainingMs: number;
  countdown: CountdownParts;
  releaseTimestampMs: number;
}

export interface ParsedImportResult {
  valid: StudentRecord[];
  errors: { row: number; reason: string }[];
}

export interface PublicVerificationResponse {
  ok: boolean;
  reason?: 'open' | 'locked' | 'countdown' | 'pending' | 'suspended' | 'invalid_credentials' | 'not_found';
  message?: string;
  releaseState?: ReleaseState;
  school?: SchoolPublic;
  student?: StudentRecord;
}

export interface DeltaSyncResponse {
  ok: boolean;
  serverTime: string;
  since: string | null;
  schools: SchoolPublic[];
  globalConfig: {
    appLogoUrl: string;
    announcementYear: string;
    maintenanceMode: boolean;
    themeId?: AppThemeId;
    fontId?: AppFontId;
    animationId?: BgAnimationId;
    updatedAt: string;
  };
}
