import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleProviderParams,
  parseStoredSessionAccessToken,
  resolveGoogleAuthState,
  serializeSessionAccessToken,
} from './googleAuthHelpers';

test('resolveGoogleAuthState keeps user signed in across refresh even before token is renewed', () => {
  assert.deepEqual(
    resolveGoogleAuthState({
      hasFirebaseUser: true,
      userEmail: 'marketingsupp01@gmail.com',
      hasAccessToken: false,
    }),
    {
      isSignedIn: true,
      hasActiveSyncToken: false,
      userLabel: 'marketingsupp01@gmail.com',
    },
  );
});

test('resolveGoogleAuthState marks active sync token when both Firebase user and access token exist', () => {
  assert.deepEqual(
    resolveGoogleAuthState({
      hasFirebaseUser: true,
      userEmail: 'vaniandriana.ch@gmail.com',
      hasAccessToken: true,
    }),
    {
      isSignedIn: true,
      hasActiveSyncToken: true,
      userLabel: 'vaniandriana.ch@gmail.com',
    },
  );
});

test('resolveGoogleAuthState returns signed out state when Firebase user is absent', () => {
  assert.deepEqual(
    resolveGoogleAuthState({
      hasFirebaseUser: false,
      userEmail: 'marketingsupp01@gmail.com',
      hasAccessToken: true,
    }),
    {
      isSignedIn: false,
      hasActiveSyncToken: false,
      userLabel: null,
    },
  );
});

test('buildGoogleProviderParams targets saved email with login_hint and uses select_account when empty', () => {
  assert.deepEqual(buildGoogleProviderParams('marketingsupp01@gmail.com'), {
    login_hint: 'marketingsupp01@gmail.com',
  });
  assert.deepEqual(buildGoogleProviderParams(''), {
    prompt: 'select_account',
  });
  assert.deepEqual(buildGoogleProviderParams(null), {
    prompt: 'select_account',
  });
});

test('serializeSessionAccessToken and parseStoredSessionAccessToken validate uid and expiry', () => {
  const now = 1_700_000_000_000;
  const serialized = serializeSessionAccessToken('ya29.test-token', 'uid-123', 3600, now);

  const valid = parseStoredSessionAccessToken(serialized, 'uid-123', now + 60_000);
  assert.equal(valid?.token, 'ya29.test-token');

  // Different user UID must not reuse token
  assert.equal(parseStoredSessionAccessToken(serialized, 'uid-other', now + 60_000), null);

  // Near-expiry (<30s left) or expired token must be rejected
  assert.equal(parseStoredSessionAccessToken(serialized, 'uid-123', now + 3300 * 1000), null);

  // Malformed JSON must fail safely
  assert.equal(parseStoredSessionAccessToken('{bad json', 'uid-123', now), null);
});

