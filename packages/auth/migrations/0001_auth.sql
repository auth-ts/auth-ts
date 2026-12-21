CREATE TABLE user (
    id TEXT NOT NULL PRIMARY KEY,
    emailAddress TEXT NOT NULL UNIQUE,
    passwordHash BLOB,
    passwordSalt BLOB,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TABLE passkey (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    webauthnCredentialId BLOB NOT NULL UNIQUE,
    webauthnAuthenticatorId BLOB NOT NULL,
    cosePublicKey BLOB NOT NULL,
    name TEXT NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX passkey_user_id_index ON passkey(userId);
--> statement-breakpoint
CREATE TABLE auth_session (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    createdAt INTEGER NOT NULL,
    expiresAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX auth_session_user_id_index ON auth_session(userId);
--> statement-breakpoint
CREATE TABLE signup_session (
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
--> statement-breakpoint
CREATE TABLE passkey_signin_attempt (
    id TEXT NOT NULL PRIMARY KEY,
    challenge BLOB NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TABLE email_code_signin_session (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    emailCodeHash BLOB NOT NULL,
    emailCodeSalt BLOB NOT NULL,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX email_code_signin_session_user_id_index ON email_code_signin_session(userId);
--> statement-breakpoint
CREATE TABLE identity_verification_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    verifyingAction TEXT NOT NULL,
    verifyingActionId TEXT NOT NULL,
    passkeyVerificationChallenge BLOB NOT NULL,
    emailCodeHash BLOB,
    emailCodeSalt BLOB,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX identity_verification_session_auth_session_id ON identity_verification_session(authSessionId);
--> statement-breakpoint
CREATE INDEX identity_verification_session_verifying_action_id_index ON identity_verification_session(verifyingActionId);
--> statement-breakpoint
CREATE TABLE email_address_update_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    newEmailAddress TEXT,
    newEmailAddressVerificationCode TEXT,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX email_address_update_session_auth_session_id_index ON email_address_update_session(authSessionId);
--> statement-breakpoint
CREATE TABLE passkey_registration_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    passkeyWebauthnCredentialId BLOB,
    passkeyCosePublicKey BLOB,
    passkeyWebauthnAuthenticatorId BLOB,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX passkey_registration_session_auth_session_id_index ON passkey_registration_session(authSessionId);
--> statement-breakpoint
CREATE TABLE passkey_deletion_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    passkeyId TEXT NOT NULL REFERENCES passkey(id) ON DELETE CASCADE,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX passkey_deletion_session_auth_session_id_index ON passkey_deletion_session(authSessionId);
--> statement-breakpoint
CREATE TABLE account_deletion_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    identityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX account_deletion_session_auth_session_id_index ON account_deletion_session(authSessionId);
--> statement-breakpoint
CREATE TABLE password_update_session (
    id TEXT NOT NULL PRIMARY KEY,
    authSessionId TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    userIdentityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX password_update_session_auth_session_id_index ON password_update_session(authSessionId);
--> statement-breakpoint
CREATE TABLE password_reset_session (
    id TEXT NOT NULL PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    secretHash BLOB NOT NULL,
    emailCodeHash BLOB NOT NULL,
    emailCodeSalt BLOB NOT NULL,
    userIdentityVerified INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX password_reset_session_user_id_index ON password_reset_session(userId);
--> statement-breakpoint
CREATE TABLE rate_limit (
    key TEXT NOT NULL PRIMARY KEY,
    tokenCount INTEGER NOT NULL,
    lastRefilledAt INTEGER NOT NULL
) STRICT;
