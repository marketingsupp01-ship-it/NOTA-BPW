import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  GOOGLE_TOKEN_STORAGE_KEY,
  buildGoogleProviderParams,
  parseStoredGoogleToken,
  resolveGoogleAuthState,
  serializeStoredGoogleToken,
  type GoogleAuthUiState,
  type StoredGoogleToken,
} from './googleAuthHelpers';

export const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

export const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
const auth = firebaseAuth;

void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback safely if persistent IndexedDB storage is restricted
});

function clearPersistedToken(): void {
  try {
    sessionStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
  try {
    localStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function readPersistedToken(expectedUid?: string | null): StoredGoogleToken | null {
  let rawSession: string | null = null;
  let rawLocal: string | null = null;
  try {
    rawSession = sessionStorage.getItem(GOOGLE_TOKEN_STORAGE_KEY);
  } catch {
    rawSession = null;
  }
  try {
    rawLocal = localStorage.getItem(GOOGLE_TOKEN_STORAGE_KEY);
  } catch {
    rawLocal = null;
  }

  const parsed =
    parseStoredGoogleToken(rawSession, expectedUid) ??
    parseStoredGoogleToken(rawLocal, expectedUid);
  if (!parsed && (rawSession || rawLocal)) {
    clearPersistedToken();
  }
  return parsed;
}

function persistToken(token: StoredGoogleToken): void {
  const serialized = serializeStoredGoogleToken(token);
  try {
    sessionStorage.setItem(GOOGLE_TOKEN_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
  try {
    localStorage.setItem(GOOGLE_TOKEN_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

function createGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const nextProvider = new GoogleAuthProvider();
  for (const scope of SHEETS_SCOPES) {
    nextProvider.addScope(scope);
  }
  nextProvider.setCustomParameters(buildGoogleProviderParams(loginHint));
  return nextProvider;
}

let isSigningIn = false;
let cachedTokenEntry: StoredGoogleToken | null = readPersistedToken();

export function initGoogleAuth(
  onAuthStateChange?: (state: GoogleAuthUiState, user: User | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user) {
      cachedTokenEntry = null;
      clearPersistedToken();
    } else if (!cachedTokenEntry || cachedTokenEntry.uid !== user.uid) {
      cachedTokenEntry = readPersistedToken(user.uid);
    }

    if (isSigningIn && !cachedTokenEntry) {
      return;
    }

    const hasValidToken = Boolean(user && cachedTokenEntry);
    const nextState = resolveGoogleAuthState({
      hasFirebaseUser: Boolean(user),
      userEmail: user?.email,
      displayName: user?.displayName,
      hasAccessToken: hasValidToken,
    });
    onAuthStateChange?.(nextState, user);
  });
}

export async function googleSignInForSheets(loginHint?: string | null): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const effectiveHint = loginHint ?? auth.currentUser?.email ?? null;
    const provider = createGoogleProvider(effectiveHint);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Token akses Google Sheets tidak ditemukan');
    }
    const entry: StoredGoogleToken = {
      accessToken: credential.accessToken,
      uid: result.user.uid,
    };
    cachedTokenEntry = entry;
    persistToken(entry);
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  const currentUid = auth.currentUser?.uid ?? null;
  if (!cachedTokenEntry) {
    cachedTokenEntry = readPersistedToken(currentUid);
  }
  if (!cachedTokenEntry) {
    return null;
  }
  if (currentUid && cachedTokenEntry.uid !== currentUid) {
    cachedTokenEntry = null;
    clearPersistedToken();
    return null;
  }
  return cachedTokenEntry.accessToken;
}

export function clearInMemoryAccessToken(): void {
  cachedTokenEntry = null;
  clearPersistedToken();
}

export async function googleSignOut(): Promise<void> {
  cachedTokenEntry = null;
  clearPersistedToken();
  await signOut(auth);
}
