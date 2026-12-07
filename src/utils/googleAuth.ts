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
  buildGoogleProviderParams,
  parseStoredSessionAccessToken,
  resolveGoogleAuthState,
  serializeSessionAccessToken,
  type GoogleAuthUiState,
} from './googleAuthHelpers';

export const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

const SESSION_TOKEN_STORAGE_KEY = 'proforma_gsheet_session_token_v1';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
}

interface GisOAuth2Client {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GisGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: () => void;
      }) => GisOAuth2Client;
    };
  };
}

export const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
const auth = firebaseAuth;

void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback safely if persistent IndexedDB storage is restricted
});

function createGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const nextProvider = new GoogleAuthProvider();
  for (const scope of SHEETS_SCOPES) {
    nextProvider.addScope(scope);
  }
  nextProvider.setCustomParameters(buildGoogleProviderParams(loginHint));
  return nextProvider;
}

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;
let cachedAccessTokenUid: string | null = null;
let gisLoadPromise: Promise<boolean> | null = null;
let silentRefreshPromise: Promise<string | null> | null = null;

function readSessionStoredToken(uid?: string | null): string | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    const parsed = parseStoredSessionAccessToken(raw, uid);
    if (!parsed) return null;
    cachedAccessToken = parsed.token;
    cachedAccessTokenExpiresAt = parsed.expiresAt;
    cachedAccessTokenUid = parsed.uid;
    return parsed.token;
  } catch {
    return null;
  }
}

function storeAccessToken(token: string, uid: string, expiresInSec = 3300): void {
  const serialized = serializeSessionAccessToken(token, uid, expiresInSec);
  const parsed = parseStoredSessionAccessToken(serialized, uid);
  cachedAccessToken = token;
  cachedAccessTokenUid = uid;
  cachedAccessTokenExpiresAt = parsed?.expiresAt ?? Date.now() + 50 * 60 * 1000;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, serialized);
    } catch {
      // Ignore sessionStorage restrictions
    }
  }
}

function clearStoredSessionToken(): void {
  cachedAccessToken = null;
  cachedAccessTokenExpiresAt = 0;
  cachedAccessTokenUid = null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore sessionStorage restrictions
    }
  }
}

function loadGoogleIdentityServicesScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const win = window as unknown as { google?: GisGlobal };
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      const checkTimer = window.setTimeout(() => {
        resolve(Boolean((window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2));
      }, 3000);
      existing.addEventListener(
        'load',
        () => {
          window.clearTimeout(checkTimer);
          resolve(Boolean((window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2));
        },
        { once: true },
      );
      existing.addEventListener(
        'error',
        () => {
          window.clearTimeout(checkTimer);
          resolve(false);
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    const timeout = window.setTimeout(() => resolve(false), 4500);
    script.onload = () => {
      window.clearTimeout(timeout);
      resolve(Boolean((window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2));
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function initGoogleAuth(
  onAuthStateChange?: (state: GoogleAuthUiState, user: User | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user) {
      clearStoredSessionToken();
    } else if (!getInMemoryAccessToken()) {
      readSessionStoredToken(user.uid);
    }
    if (isSigningIn && !getInMemoryAccessToken()) {
      return;
    }
    const nextState = resolveGoogleAuthState({
      hasFirebaseUser: Boolean(user),
      userEmail: user?.email,
      displayName: user?.displayName,
      hasAccessToken: Boolean(user && getInMemoryAccessToken()),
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
    storeAccessToken(credential.accessToken, result.user.uid);
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function refreshSheetsAccessTokenSilently(
  loginHint?: string | null,
): Promise<string | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;

  const active = getInMemoryAccessToken();
  if (active) return active;

  const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
  if (!clientId) return null;

  if (silentRefreshPromise) {
    return silentRefreshPromise;
  }

  silentRefreshPromise = (async () => {
    const loaded = await loadGoogleIdentityServicesScript();
    if (!loaded) return null;

    const oauth2 = (window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2;
    if (!oauth2?.initTokenClient) return null;

    const hint = (loginHint ?? currentUser.email ?? '').trim() || undefined;
    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (token: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(token);
      };

      const timer = window.setTimeout(() => finish(null), 5000);
      try {
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: SHEETS_SCOPES.join(' '),
          hint,
          callback: (resp: GisTokenResponse) => {
            if (resp.access_token && !resp.error) {
              const expiresIn = Number(resp.expires_in) || 3300;
              storeAccessToken(resp.access_token, currentUser.uid, expiresIn);
              finish(resp.access_token);
            } else {
              finish(null);
            }
          },
          error_callback: () => finish(null),
        });
        client.requestAccessToken({ prompt: '', hint });
      } catch {
        finish(null);
      }
    });
  })().finally(() => {
    silentRefreshPromise = null;
  });

  return silentRefreshPromise;
}

export function getInMemoryAccessToken(): string | null {
  const uid = auth.currentUser?.uid;
  if (
    cachedAccessToken &&
    (!uid || !cachedAccessTokenUid || cachedAccessTokenUid === uid) &&
    (cachedAccessTokenExpiresAt === 0 || cachedAccessTokenExpiresAt > Date.now() + 30_000)
  ) {
    return cachedAccessToken;
  }
  return readSessionStoredToken(uid);
}

export function clearInMemoryAccessToken(): void {
  clearStoredSessionToken();
}

export async function googleSignOut(): Promise<void> {
  clearStoredSessionToken();
  await signOut(auth);
}

