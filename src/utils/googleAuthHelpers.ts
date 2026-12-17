export interface GoogleAuthUiState {
  isSignedIn: boolean;
  hasActiveSyncToken: boolean;
  userLabel: string | null;
}

export interface StoredGoogleToken {
  accessToken: string;
  uid: string;
}

export const GOOGLE_TOKEN_STORAGE_KEY = 'proforma_google_sheets_token_v1';

export function resolveGoogleAuthState(params: {
  hasFirebaseUser: boolean;
  userEmail?: string | null;
  displayName?: string | null;
  hasAccessToken: boolean;
}): GoogleAuthUiState {
  if (!params.hasFirebaseUser) {
    return {
      isSignedIn: false,
      hasActiveSyncToken: false,
      userLabel: null,
    };
  }

  const label = params.userEmail?.trim() || params.displayName?.trim() || 'Akun Google';
  return {
    isSignedIn: true,
    hasActiveSyncToken: Boolean(params.hasAccessToken),
    userLabel: label,
  };
}

export function buildGoogleProviderParams(
  loginHint?: string | null,
): Record<string, string> {
  const hint = loginHint?.trim();
  if (hint) {
    return { login_hint: hint };
  }
  return { prompt: 'select_account' };
}

export function parseStoredGoogleToken(
  raw: string | null,
  expectedUid?: string | null,
): StoredGoogleToken | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredGoogleToken>;
    const accessToken =
      typeof parsed.accessToken === 'string' ? parsed.accessToken.trim() : '';
    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    if (!accessToken || !uid) {
      return null;
    }
    if (expectedUid && expectedUid.trim() && uid !== expectedUid.trim()) {
      return null;
    }
    return { accessToken, uid };
  } catch {
    return null;
  }
}

export function serializeStoredGoogleToken(token: StoredGoogleToken): string {
  return JSON.stringify(token);
}

