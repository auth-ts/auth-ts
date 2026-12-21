CREATE TABLE users (
    id TEXT NOT NULL PRIMARY KEY,
    emailAddress TEXT NOT NULL UNIQUE,
    passwordHash BLOB,
    passwordSalt BLOB,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE TABLE passkeys (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    webauthnCredentialId BLOB NOT NULL UNIQUE,
    webauthnAuthenticatorId BLOB NOT NULL,
    cosePublicKey BLOB NOT NULL,
    name TEXT NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX passkeysUserIdIndex ON passkeys(userId);

CREATE TABLE authSessions (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    createdAt INTEGER NOT NULL,
    expiresAt INTEGER NOT NULL
) STRICT;

CREATE INDEX authSessionsUserIdIndex ON authSessions(userId);

CREATE INDEX authSessionsExpiresAtIndex ON authSessions(expiresAt);

CREATE TABLE signupSessions (
    id TEXT NOT NULL PRIMARY KEY,
    secretHash BLOB NOT NULL,
    targetUserId TEXT NOT NULL,
    emailAddress TEXT NOT NULL,
    emailAddressVerificationCode TEXT NOT NULL,
    emailAddressVerified INTEGER NOT NULL DEFAULT 0,
    passkeyWebauthnCredentialId BLOB,
    passkeyCosePublicKey BLOB,
    passkeyWebauthnAuthenticatorId BLOB,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE TABLE passkeySigninAttempts (
    id TEXT NOT NULL PRIMARY KEY,
    challenge BLOB NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE TABLE emailCodeSigninSessions (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    emailCodeHash BLOB NOT NULL,
    emailCodeSalt BLOB NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX emailCodeSigninSessionsUserIdIndex ON emailCodeSigninSessions(userId);

CREATE TABLE identityVerificationSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    verifyingAction TEXT NOT NULL,
    verifyingActionId TEXT NOT NULL,
    passkeyVerificationChallenge BLOB NOT NULL,
    emailCodeHash BLOB,
    emailCodeSalt BLOB,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX identityVerificationSessionsAuthSessionId ON identityVerificationSessions(authSessionId);

CREATE INDEX identityVerificationSessionsVerifyingActionIdIndex ON identityVerificationSessions(verifyingActionId);

CREATE TABLE emailAddressUpdateSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    newEmailAddress TEXT,
    newEmailAddressVerificationCode TEXT,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX emailAddressUpdateSessionsAuthSessionIdIndex ON emailAddressUpdateSessions(authSessionId);

CREATE TABLE passkeyRegistrationSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    passkeyWebauthnCredentialId BLOB,
    passkeyCosePublicKey BLOB,
    passkeyWebauthnAuthenticatorId BLOB,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX passkeyRegistrationSessionsAuthSessionIdIndex ON passkeyRegistrationSessions(authSessionId);

CREATE TABLE passkeyDeletionSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    passkeyId TEXT NOT NULL REFERENCES passkeys(id) ON DELETE CASCADE,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX passkeyDeletionSessionsAuthSessionIdIndex ON passkeyDeletionSessions(authSessionId);

CREATE TABLE accountDeletionSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX accountDeletionSessionsAuthSessionIdIndex ON accountDeletionSessions(authSessionId);

CREATE TABLE passwordUpdateSessions (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES authSessions(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    userIdentityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX passwordUpdateSessionsAuthSessionIdIndex ON passwordUpdateSessions(authSessionId);

CREATE TABLE passwordResetSessions (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    emailCodeHash BLOB NOT NULL,
    emailCodeSalt BLOB NOT NULL,
    userIdentityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;

CREATE INDEX passwordResetSessionsUserIdIndex ON passwordResetSessions(userId);
