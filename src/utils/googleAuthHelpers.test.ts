import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleProviderParams,
  parseStoredGoogleToken,
  resolveGoogleAuthState,
  serializeStoredGoogleToken,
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

test('serializeStoredGoogleToken and parseStoredGoogleToken persist tokens without local timeout expiry and reject malformed or mismatched UID tokens', () => {
  const serialized = serializeStoredGoogleToken({
    accessToken: 'ya29.test-token',
    uid: 'uid-123',
  });

  assert.deepEqual(parseStoredGoogleToken(serialized, 'uid-123'), {
    accessToken: 'ya29.test-token',
    uid: 'uid-123',
  });

  // Backwards-compatible with older stored payloads that included an old expiresAt field
  const legacyPayload = JSON.stringify({
    accessToken: 'ya29.legacy-token',
    uid: 'uid-123',
    expiresAt: 1,
  });
  assert.deepEqual(parseStoredGoogleToken(legacyPayload, 'uid-123'), {
    accessToken: 'ya29.legacy-token',
    uid: 'uid-123',
  });

  // Matching without expectedUid succeeds (used on synchronous startup hydration)
  assert.deepEqual(parseStoredGoogleToken(serialized, undefined), {
    accessToken: 'ya29.test-token',
    uid: 'uid-123',
  });

  // Different Firebase UID returns null
  assert.equal(parseStoredGoogleToken(serialized, 'uid-other'), null);

  // Malformed or incomplete payloads return null
  assert.equal(parseStoredGoogleToken(null, 'uid-123'), null);
  assert.equal(parseStoredGoogleToken('not-json', 'uid-123'), null);
  assert.equal(
    parseStoredGoogleToken(JSON.stringify({ accessToken: '', uid: 'uid-123' }), 'uid-123'),
    null,
  );
});
