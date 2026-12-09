import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AppFontId,
  AppThemeId,
  BgAnimationId,
  PlatformGlobalConfig,
  PublicVerificationResponse,
  SchoolPublic,
  SklTemplateConfig,
  StudentRecord,
} from '../types/portal';
import { getReleaseState, normalizeSklConfig } from '../utils/portalLogic';
import { auth, db, emitSyncSignal, handleFirestoreError, OperationType } from './firebase';

export interface CloudPublicConfig {
  appLogoUrl: string;
  announcementYear: string;
  maintenanceMode: boolean;
  themeId: AppThemeId;
  fontId: AppFontId;
  animationId: BgAnimationId;
  defaultAppsScriptUrl?: string;
  updatedAtIso?: string;
}

function hasVerifiedFirebaseUser(): boolean {
  return Boolean(auth.currentUser && auth.currentUser.emailVerified);
}

function getVerifiedUid(): string | null {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return null;
  return auth.currentUser.uid;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildStudentLookupKeys(
  schoolId: string,
  student: Pick<StudentRecord, 'nisn' | 'nis' | 'birthDate' | 'examToken'>,
): Promise<string[]> {
  const keys = new Set<string>();
  const cleanNisn = student.nisn.trim().toLowerCase();
  const cleanNis = (student.nis || '').trim().toLowerCase();
  const cleanDob = (student.birthDate || '').trim();
  const cleanToken = (student.examToken || '').trim().toLowerCase();

  if (cleanNisn && cleanDob) {
    keys.add(await sha256Hex(`${schoolId}|id:${cleanNisn}|dob:${cleanDob}`));
  }
  if (cleanNis && cleanDob) {
    keys.add(await sha256Hex(`${schoolId}|id:${cleanNis}|dob:${cleanDob}`));
  }
  if (cleanNisn && cleanToken) {
    keys.add(await sha256Hex(`${schoolId}|id:${cleanNisn}|tok:${cleanToken}`));
  }
  if (cleanNis && cleanToken) {
    keys.add(await sha256Hex(`${schoolId}|id:${cleanNis}|tok:${cleanToken}`));
  }
  return Array.from(keys);
}

// ============================================================================
// 1. GLOBAL PUBLIC CONFIG & APPEARANCE REAL-TIME SYNC (/portal_public/config)
// ============================================================================

export function subscribePortalPublicConfig(
  onUpdate: (cfg: CloudPublicConfig) => void,
): Unsubscribe {
  const ref = doc(db, 'portal_public', 'config');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() as Record<string, unknown>;
      onUpdate({
        appLogoUrl: typeof d.appLogoUrl === 'string' ? d.appLogoUrl : '',
        announcementYear: typeof d.announcementYear === 'string' ? d.announcementYear : '2025/2026',
        maintenanceMode: Boolean(d.maintenanceMode),
        themeId: (typeof d.themeId === 'string' ? d.themeId : 'executive-navy') as AppThemeId,
        fontId: (typeof d.fontId === 'string' ? d.fontId : 'editorial') as AppFontId,
        animationId: (typeof d.animationId === 'string' ? d.animationId : 'aurora-mesh') as BgAnimationId,
        defaultAppsScriptUrl: typeof d.defaultAppsScriptUrl === 'string' ? d.defaultAppsScriptUrl : '',
        updatedAtIso:
          typeof (d.updatedAt as { toDate?: () => Date })?.toDate === 'function'
            ? (d.updatedAt as { toDate: () => Date }).toDate().toISOString()
            : undefined,
      });
    },
    () => {
      // Quietly tolerate offline or uninitialized doc
    },
  );
}

export async function savePortalPublicConfigToCloud(
  partial: Partial<PlatformGlobalConfig>,
): Promise<boolean> {
  if (!hasVerifiedFirebaseUser()) return false;
  const path = 'portal_public/config';
  try {
    const ref = doc(db, 'portal_public', 'config');
    const existingSnap = await getDoc(ref).catch(() => null);
    const existing = existingSnap?.exists() ? (existingSnap.data() as Record<string, unknown>) : {};

    const payload = {
      appLogoUrl: String(
        partial.appLogoUrl !== undefined ? partial.appLogoUrl : existing.appLogoUrl || '',
      ).slice(0, 260_000),
      announcementYear: String(
        partial.announcementYear !== undefined
          ? partial.announcementYear
          : existing.announcementYear || '2025/2026',
      ).slice(0, 20),
      maintenanceMode:
        partial.maintenanceMode !== undefined
          ? Boolean(partial.maintenanceMode)
          : Boolean(existing.maintenanceMode),
      themeId: String(
        partial.themeId !== undefined ? partial.themeId : existing.themeId || 'executive-navy',
      ).slice(0, 40),
      fontId: String(
        partial.fontId !== undefined ? partial.fontId : existing.fontId || 'editorial',
      ).slice(0, 40),
      animationId: String(
        partial.animationId !== undefined ? partial.animationId : existing.animationId || 'aurora-mesh',
      ).slice(0, 40),
      defaultAppsScriptUrl: String(
        partial.defaultAppsScriptUrl !== undefined
          ? partial.defaultAppsScriptUrl
          : existing.defaultAppsScriptUrl || '',
      ).slice(0, 400),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
    await emitSyncSignal();
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Non-blocking cloud mirror failure (local/server persistence already succeeded)
    }
    return false;
  }
}

// ============================================================================
// 2. MULTI-DEVICE SCHOOL & ASSET CLOUD MIRROR (/portal_schools/{schoolId})
// ============================================================================

export async function mirrorSchoolToCloud(school: SchoolPublic): Promise<boolean> {
  const uid = getVerifiedUid();
  if (!uid) return false;

  const schoolPath = `portal_schools/${school.schoolId}`;
  try {
    const schoolRef = doc(db, 'portal_schools', school.schoolId);
    const existingSnap = await getDoc(schoolRef).catch(() => null);
    const existingOwnerUid =
      existingSnap?.exists() && typeof existingSnap.data()?.ownerUid === 'string'
        ? String(existingSnap.data().ownerUid)
        : uid;

    const schoolDocPayload = {
      schoolId: school.schoolId.slice(0, 64),
      slug: school.slug.slice(0, 80),
      name: school.name.slice(0, 140),
      jenjang: school.jenjang,
      npsn: school.npsn.slice(0, 12),
      address: (school.address || '').slice(0, 240),
      city: (school.city || '').slice(0, 100),
      province: (school.province || '').slice(0, 100),
      principalName: (school.principalName || '').slice(0, 120),
      principalNip: (school.principalNip || '').slice(0, 40),
      status: school.status,
      timezone: school.timezone,
      releaseAt: school.releaseAt.slice(0, 40),
      isReleaseLocked: Boolean(school.isReleaseLocked),
      loginMethod: school.loginMethod,
      sklMode: school.sklMode === 'drive' ? 'drive' : 'auto',
      sklDriveFolderUrl: (school.sklDriveFolderUrl || '').slice(0, 400),
      letterHeaderTitle: (school.letterHeaderTitle || '').slice(0, 180),
      letterHeaderSubtitle: (school.letterHeaderSubtitle || '').slice(0, 240),
      letterNumberPrefix: (school.letterNumberPrefix || '').slice(0, 80),
      letterCity: (school.letterCity || '').slice(0, 100),
      signerTitle: (school.signerTitle || '').slice(0, 100),
      passMessage: (school.passMessage || '').slice(0, 500),
      failMessage: (school.failMessage || '').slice(0, 500),
      pendingMessage: (school.pendingMessage || '').slice(0, 500),
      ownerUid: existingOwnerUid.slice(0, 128),
      updatedAt: serverTimestamp(),
    };

    await setDoc(schoolRef, schoolDocPayload);

    // Mirror school visual assets into bounded subcollection docs (prevents 1MB limit overflow)
    const assets: { id: 'logo' | 'regionalLogo' | 'signature' | 'stamp'; url: string }[] = [
      { id: 'logo', url: school.logoUrl || '' },
      { id: 'regionalLogo', url: school.regionalLogoUrl || '' },
      { id: 'signature', url: school.principalSignatureUrl || '' },
      { id: 'stamp', url: school.schoolStampUrl || '' },
    ];

    for (const asset of assets) {
      const assetRef = doc(db, 'portal_schools', school.schoolId, 'assets', asset.id);
      await setDoc(assetRef, {
        schoolId: school.schoolId.slice(0, 64),
        ownerUid: existingOwnerUid.slice(0, 128),
        assetType: asset.id,
        dataUrl: asset.url.slice(0, 260_000),
        updatedAt: serverTimestamp(),
      });
    }

    // Mirror SKL template config
    const normalizedSkl = normalizeSklConfig(school.sklConfig, school);
    const sklRef = doc(db, 'portal_schools', school.schoolId, 'skl_template', 'default');
    await setDoc(sklRef, {
      schoolId: school.schoolId.slice(0, 64),
      ownerUid: existingOwnerUid.slice(0, 128),
      headerAlign: normalizedSkl.headerAlign,
      logoPosition: normalizedSkl.logoPosition,
      showRegionalLogo: Boolean(normalizedSkl.showRegionalLogo),
      showSchoolLogo: Boolean(normalizedSkl.showSchoolLogo),
      fontFamily: normalizedSkl.fontFamily,
      marginTopMm: normalizedSkl.marginTopMm,
      marginBottomMm: normalizedSkl.marginBottomMm,
      marginLeftMm: normalizedSkl.marginLeftMm,
      marginRightMm: normalizedSkl.marginRightMm,
      lineHeight: normalizedSkl.lineHeight,
      documentTitle: normalizedSkl.documentTitle.slice(0, 120),
      documentTitleSize: normalizedSkl.documentTitleSize,
      openingText: normalizedSkl.openingText.slice(0, 600),
      decisionIntroText: normalizedSkl.decisionIntroText.slice(0, 400),
      closingText: normalizedSkl.closingText.slice(0, 600),
      bodyFontSize: normalizedSkl.bodyFontSize,
      showAverageScore: Boolean(normalizedSkl.showAverageScore),
      showMajor: Boolean(normalizedSkl.showMajor),
      showNotes: Boolean(normalizedSkl.showNotes),
      showStamp: Boolean(normalizedSkl.showStamp),
      showSignature: Boolean(normalizedSkl.showSignature),
      headerLines: normalizedSkl.headerLines.slice(0, 6),
      updatedAt: serverTimestamp(),
    });

    await emitSyncSignal();
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, schoolPath);
    } catch {
      // Non-blocking cloud mirror
    }
    return false;
  }
}

export async function mirrorStudentsToCloud(
  school: SchoolPublic,
  students: StudentRecord[],
): Promise<boolean> {
  const uid = getVerifiedUid();
  if (!uid) return false;
  const basePath = `portal_schools/${school.schoolId}/students`;
  try {
    // Ensure parent school doc exists first (Master Gate invariant)
    await mirrorSchoolToCloud(school);
    const schoolSnap = await getDoc(doc(db, 'portal_schools', school.schoolId));
    const ownerUid =
      schoolSnap.exists() && typeof schoolSnap.data()?.ownerUid === 'string'
        ? String(schoolSnap.data().ownerUid)
        : uid;

    // Batch in chunks of 120 ops (well below Firestore 500 batch limit)
    const ops: { ref: ReturnType<typeof doc>; data: Record<string, unknown> }[] = [];

    for (const st of students) {
      const cleanStudent = {
        schoolId: school.schoolId.slice(0, 64),
        studentId: st.studentId.slice(0, 80),
        ownerUid: ownerUid.slice(0, 128),
        nisn: st.nisn.slice(0, 20),
        nis: (st.nis || '').slice(0, 24),
        name: st.name.slice(0, 140),
        className: st.className.slice(0, 40),
        major: (st.major || '').slice(0, 80),
        birthPlace: (st.birthPlace || '').slice(0, 80),
        birthDate: st.birthDate.slice(0, 20),
        examToken: (st.examToken || '').slice(0, 40),
        status: st.status,
        averageScore: typeof st.averageScore === 'number' ? st.averageScore : -1,
        sklNumber: (st.sklNumber || '').slice(0, 80),
        notes: (st.notes || '').slice(0, 400),
        photoUrl: (st.photoUrl || '').slice(0, 260_000),
        sklDriveFileId: (st.sklDriveFileId || '').slice(0, 120),
        sklDriveUrl: (st.sklDriveUrl || '').slice(0, 400),
        updatedAt: serverTimestamp(),
      };

      ops.push({
        ref: doc(db, 'portal_schools', school.schoolId, 'students', st.studentId),
        data: cleanStudent,
      });

      const lookupKeys = await buildStudentLookupKeys(school.schoolId, st);
      for (const key of lookupKeys) {
        ops.push({
          ref: doc(db, 'portal_schools', school.schoolId, 'student_lookup', key),
          data: {
            ...cleanStudent,
            lookupKey: key,
          },
        });
      }
    }

    for (let i = 0; i < ops.length; i += 120) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 120)) {
        batch.set(op.ref, op.data);
      }
      await batch.commit();
    }

    await emitSyncSignal();
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, basePath);
    } catch {
      // Non-blocking cloud mirror
    }
    return false;
  }
}

export async function deleteStudentFromCloud(
  schoolId: string,
  student: Pick<StudentRecord, 'studentId' | 'nisn' | 'nis' | 'birthDate' | 'examToken'>,
): Promise<void> {
  if (!hasVerifiedFirebaseUser()) return;
  try {
    await deleteDoc(doc(db, 'portal_schools', schoolId, 'students', student.studentId));
    const keys = await buildStudentLookupKeys(schoolId, student);
    for (const key of keys) {
      await deleteDoc(doc(db, 'portal_schools', schoolId, 'student_lookup', key)).catch(() => {});
    }
    await emitSyncSignal();
  } catch {
    // Non-blocking
  }
}

// ============================================================================
// 3. PUBLIC STUDENT PORTAL READ & ZERO-ENUMERATION VERIFICATION FROM CLOUD
// ============================================================================

export async function fetchSchoolBySlugFromCloud(slug: string): Promise<SchoolPublic | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return null;
  try {
    const q = query(
      collection(db, 'portal_schools'),
      where('slug', '==', cleanSlug),
      where('status', '==', 'Approved'),
      limit(1),
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const docSnap = snap.docs[0];
    const d = docSnap.data() as Record<string, unknown>;
    const schoolId = String(d.schoolId || docSnap.id);

    const [logoSnap, regSnap, sigSnap, stampSnap, sklSnap] = await Promise.all([
      getDoc(doc(db, 'portal_schools', schoolId, 'assets', 'logo')).catch(() => null),
      getDoc(doc(db, 'portal_schools', schoolId, 'assets', 'regionalLogo')).catch(() => null),
      getDoc(doc(db, 'portal_schools', schoolId, 'assets', 'signature')).catch(() => null),
      getDoc(doc(db, 'portal_schools', schoolId, 'assets', 'stamp')).catch(() => null),
      getDoc(doc(db, 'portal_schools', schoolId, 'skl_template', 'default')).catch(() => null),
    ]);

    const updatedAtIso =
      typeof (d.updatedAt as { toDate?: () => Date })?.toDate === 'function'
        ? (d.updatedAt as { toDate: () => Date }).toDate().toISOString()
        : new Date().toISOString();

    const base: SchoolPublic = {
      schoolId,
      slug: String(d.slug || cleanSlug),
      name: String(d.name || ''),
      jenjang: (String(d.jenjang || 'SMA/MA') as SchoolPublic['jenjang']),
      npsn: String(d.npsn || ''),
      address: String(d.address || ''),
      city: String(d.city || ''),
      province: String(d.province || ''),
      principalName: String(d.principalName || ''),
      principalNip: String(d.principalNip || ''),
      logoUrl: logoSnap?.exists() ? String(logoSnap.data()?.dataUrl || '') : '',
      regionalLogoUrl: regSnap?.exists() ? String(regSnap.data()?.dataUrl || '') : '',
      principalSignatureUrl: sigSnap?.exists() ? String(sigSnap.data()?.dataUrl || '') : '',
      schoolStampUrl: stampSnap?.exists() ? String(stampSnap.data()?.dataUrl || '') : '',
      status: String(d.status || 'Approved') as SchoolPublic['status'],
      timezone: String(d.timezone || 'WIB') as SchoolPublic['timezone'],
      releaseAt: String(d.releaseAt || ''),
      isReleaseLocked: Boolean(d.isReleaseLocked),
      loginMethod: String(d.loginMethod || 'both') as SchoolPublic['loginMethod'],
      sklMode: d.sklMode === 'drive' ? 'drive' : 'auto',
      sklDriveFolderUrl: String(d.sklDriveFolderUrl || ''),
      letterHeaderTitle: String(d.letterHeaderTitle || ''),
      letterHeaderSubtitle: String(d.letterHeaderSubtitle || ''),
      letterNumberPrefix: String(d.letterNumberPrefix || ''),
      letterCity: String(d.letterCity || ''),
      signerTitle: String(d.signerTitle || 'Kepala Sekolah'),
      passMessage: String(d.passMessage || ''),
      failMessage: String(d.failMessage || ''),
      pendingMessage: String(d.pendingMessage || ''),
      syncStatus: 'Synced',
      lastSyncAt: updatedAtIso,
      ownerUid: String(d.ownerUid || ''),
      createdAt: updatedAtIso,
      updatedAt: updatedAtIso,
    };

    if (sklSnap?.exists()) {
      const sData = sklSnap.data() as Partial<SklTemplateConfig>;
      base.sklConfig = normalizeSklConfig(sData, base);
    }

    return base;
  } catch {
    return null;
  }
}

export async function verifyStudentFromCloud(
  school: SchoolPublic,
  identifier: string,
  birthDate?: string,
  examToken?: string,
): Promise<PublicVerificationResponse> {
  const releaseState = getReleaseState(school, Date.now());
  if (!releaseState.canAccess) {
    return {
      ok: false,
      reason: releaseState.reason,
      releaseState,
      school,
      message:
        releaseState.reason === 'locked'
          ? 'Pengumuman masih dikunci oleh Admin Sekolah.'
          : 'Pengumuman belum dibuka sesuai jadwal.',
    };
  }

  const cleanId = identifier.trim().toLowerCase();
  const cleanDob = (birthDate || '').trim();
  const cleanToken = (examToken || '').trim().toLowerCase();

  let key = '';
  if (cleanToken) {
    key = await sha256Hex(`${school.schoolId}|id:${cleanId}|tok:${cleanToken}`);
  } else if (cleanDob) {
    key = await sha256Hex(`${school.schoolId}|id:${cleanId}|dob:${cleanDob}`);
  } else {
    return {
      ok: false,
      reason: 'invalid_credentials',
      message: 'Tanggal lahir atau kode token wajib diisi.',
    };
  }

  try {
    const snap = await getDoc(doc(db, 'portal_schools', school.schoolId, 'student_lookup', key));
    if (!snap.exists()) {
      return {
        ok: false,
        reason: 'invalid_credentials',
        school,
        message: 'Data NISN/NIS dan verifikasi tidak cocok. Periksa kembali identitas Anda.',
      };
    }
    const d = snap.data() as Record<string, unknown>;
    const avg = typeof d.averageScore === 'number' && d.averageScore >= 0 ? d.averageScore : null;
    const student: StudentRecord = {
      schoolId: school.schoolId,
      studentId: String(d.studentId || ''),
      nisn: String(d.nisn || ''),
      nis: String(d.nis || ''),
      name: String(d.name || ''),
      className: String(d.className || ''),
      major: String(d.major || ''),
      birthPlace: String(d.birthPlace || ''),
      birthDate: String(d.birthDate || ''),
      examToken: String(d.examToken || ''),
      status: String(d.status || 'DITUNDA') as StudentRecord['status'],
      averageScore: avg,
      sklNumber: String(d.sklNumber || ''),
      notes: String(d.notes || ''),
      photoUrl: String(d.photoUrl || ''),
      sklDriveFileId: String(d.sklDriveFileId || ''),
      sklDriveUrl: String(d.sklDriveUrl || ''),
      updatedAt: new Date().toISOString(),
    };
    return {
      ok: true,
      reason: 'open',
      releaseState,
      school,
      student,
    };
  } catch {
    return {
      ok: false,
      reason: 'invalid_credentials',
      school,
      message: 'Data belum ditemukan atau pengumuman masih dikunci oleh sekolah.',
    };
  }
}
