export interface GoogleAuthUiState {
  isSignedIn: boolean;
  hasActiveSyncToken: boolean;
  userLabel: string | null;
}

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

export interface StoredSessionToken {
  token: string;
  uid: string;
  expiresAt: number;
}

export function serializeSessionAccessToken(
  token: string,
  uid: string,
  expiresInSec = 3300,
  nowMs = Date.now(),
): string {
  // Keep a safety buffer (2 min) and cap lifetime at 55 min
  const ttlSec = Math.max(60, Math.min(Number(expiresInSec) || 3300, 3300));
  const payload: StoredSessionToken = {
    token,
    uid,
    expiresAt: nowMs + ttlSec * 1000,
  };
  return JSON.stringify(payload);
}

export function parseStoredSessionAccessToken(
  raw: string | null,
  expectedUid: string,
  nowMs = Date.now(),
): StoredSessionToken | null {
  if (!raw || !expectedUid) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSessionToken>;
    if (
      typeof parsed?.token !== 'string' ||
      !parsed.token ||
      typeof parsed?.uid !== 'string' ||
      parsed.uid !== expectedUid ||
      typeof parsed?.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= nowMs + 30_000
    ) {
      return null;
    }
    return {
      token: parsed.token,
      uid: parsed.uid,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

