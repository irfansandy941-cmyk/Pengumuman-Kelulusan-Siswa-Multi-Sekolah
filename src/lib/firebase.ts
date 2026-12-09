import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};

const RESOLVED_FIRESTORE_DB_ID =
  typedFirebaseConfig.firestoreDatabaseId || 'ai-studio-78f17c5c-60b7-4db0-8994-3ccc037b8462';

const app = initializeApp(typedFirebaseConfig);
export const db = getFirestore(app, RESOLVED_FIRESTORE_DB_ID);
export const auth = getAuth(app);

// Google Workspace OAuth Scopes (strictly matching provisioned scopes)
export const WORKSPACE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

// Keep OAuth access token strictly in JavaScript memory (NEVER localStorage/sessionStorage)
let cachedWorkspaceAccessToken: string | null = null;
let cachedWorkspaceUser: User | null = null;

// Unique identifier per tab/device to ignore our own sync signals
function createDeviceSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `dev-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const DEVICE_SESSION_ID = createDeviceSessionId();

const SYNC_BROADCAST_CHANNEL = 'portal_kelulusan_sync_v2';

export const FIREBASE_PUBLIC_SUMMARY = {
  projectId: typedFirebaseConfig.projectId,
  firestoreDatabaseId: RESOLVED_FIRESTORE_DB_ID,
  authDomain: typedFirebaseConfig.authDomain,
  appId: typedFirebaseConfig.appId,
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on /test/connection confirms Firestore server is reachable
    return true;
  }
}

// Run startup connectivity probe once
void testFirestoreConnection();

// Clear in-memory Workspace OAuth token immediately when user signs out
onAuthStateChanged(auth, (user) => {
  cachedWorkspaceUser = user;
  if (!user) {
    cachedWorkspaceAccessToken = null;
  }
});

export function initGoogleAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, (user) => {
    cachedWorkspaceUser = user;
    if (!user) {
      cachedWorkspaceAccessToken = null;
    }
    cb(user);
  });
}

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceAccessToken;
}

export function getWorkspaceCurrentUser(): User | null {
  return cachedWorkspaceUser || auth.currentUser;
}

export async function googleSignIn(): Promise<{ user: User; accessToken: string }> {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_OAUTH_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || '';
  if (!accessToken) {
    throw new Error('Izin akses Google Sheets & Drive belum diberikan. Silakan coba masuk kembali.');
  }
  cachedWorkspaceAccessToken = accessToken;
  cachedWorkspaceUser = result.user;
  return { user: result.user, accessToken };
}

export async function ensureWorkspaceAccessToken(): Promise<string> {
  if (cachedWorkspaceAccessToken) return cachedWorkspaceAccessToken;
  const { accessToken } = await googleSignIn();
  return accessToken;
}

export async function logoutGoogle(): Promise<void> {
  cachedWorkspaceAccessToken = null;
  cachedWorkspaceUser = null;
  await signOut(auth);
}

// ============================================================================
// REAL-TIME SYNC SIGNALS (Firestore sync_signals/global + BroadcastChannel)
// Firestore strictly carries ONLY lightweight sync signals — NEVER student/school
// payloads — keeping quota minimal and never overwriting Base64 school logos.
// ============================================================================

export async function emitSyncSignal(): Promise<void> {
  // 1. Instant same-browser multi-tab notification
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      const bc = new BroadcastChannel(SYNC_BROADCAST_CHANNEL);
      bc.postMessage({
        type: 'sync_signal',
        updated_by: DEVICE_SESSION_ID,
        ts: Date.now(),
      });
      bc.close();
    } catch {
      // BroadcastChannel unavailable in restricted contexts
    }
  }

  // 2. Cross-device real-time signal via Firestore (when signed in with verified Firebase account)
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  try {
    await setDoc(doc(db, 'sync_signals', 'global'), {
      last_updated: serverTimestamp(),
      updated_by: DEVICE_SESSION_ID,
    });
  } catch {
    // Non-blocking: backend persistence already succeeded
  }
}

export function subscribeSyncSignal(onRemoteChange: (updatedBy: string) => void): Unsubscribe {
  let isInitialFirestoreSnap = true;
  let lastNotifiedAt = 0;

  const triggerSafe = (updatedBy: string) => {
    if (!updatedBy || updatedBy === DEVICE_SESSION_ID) return;
    const now = Date.now();
    // Small debounce window to avoid double-fetching when BroadcastChannel + Firestore fire together
    if (now - lastNotifiedAt < 350) return;
    lastNotifiedAt = now;
    onRemoteChange(updatedBy);
  };

  // 1. Listen to Firestore sync_signals/global for cross-device real-time sync
  const unsubFirestore = onSnapshot(
    doc(db, 'sync_signals', 'global'),
    (snap) => {
      if (isInitialFirestoreSnap) {
        isInitialFirestoreSnap = false;
        return;
      }
      if (!snap.exists()) return;
      const data = snap.data() as { updated_by?: unknown };
      const updatedBy = typeof data?.updated_by === 'string' ? data.updated_by : '';
      triggerSafe(updatedBy);
    },
    () => {
      // Quietly tolerate offline or unauthenticated reads; BroadcastChannel & polling still work
    },
  );

  // 2. Listen to BroadcastChannel for instant multi-tab sync in same browser
  let bc: BroadcastChannel | null = null;
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      bc = new BroadcastChannel(SYNC_BROADCAST_CHANNEL);
      bc.onmessage = (event: MessageEvent<{ type?: string; updated_by?: string }>) => {
        if (event.data?.type === 'sync_signal' && typeof event.data.updated_by === 'string') {
          triggerSafe(event.data.updated_by);
        }
      };
    } catch {
      bc = null;
    }
  }

  return () => {
    unsubFirestore();
    if (bc) {
      try {
        bc.close();
      } catch {
        // Ignore
      }
    }
  };
}
