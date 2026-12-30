# Security Policy

## Reporting a vulnerability

Do **not** open a public GitHub issue for security vulnerabilities.

Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/auth-ts/auth-ts/security/advisories/new). Include:

- A description of the vulnerability and its security impact
- Minimal steps to reproduce or a proof of concept
- Affected package versions and configuration options (for example, database dialect, sign-in methods, or proxy setup)
- Any suggested remediation, if known

## Security fixes

We fix security problems of any severity when they come up, and publish the fix in a new version of `@auth-ts/auth`. Update to the latest version to get it.

## Coordinated disclosure

Please keep the details private until a fix is available, and agree with us on when to publish them.

## Security testing

### Passkeys and WebAuthn

On December 30, 2026, we tested the passkey flows of the [TanStack Start example for D1](https://github.com/auth-ts/auth-ts/tree/14c4b93c1ae59d42f5df0436c586177f82f27fc4/examples/tanstack-start-d1) at commit [`14c4b93c`](https://github.com/auth-ts/auth-ts/commit/14c4b93c1ae59d42f5df0436c586177f82f27fc4). **All 163 attack cases were refused with the expected error.** None of them changed a user, session or passkey, or set an unexpected cookie.

The cases include the scenarios that apply here from [The State of Passkeys: Studying the Adoption and Security of Passkeys on the Web](https://www.usenix.org/conference/usenixsecurity26/presentation/jannett) (USENIX Security 2026), and additional checks of our own, such as for key algorithms and user handles.

**This was internal testing. It isn't an independent security audit or an endorsement,** by the authors of the paper or anyone else. The example ran on a local server with a local database and simulated authenticators. We didn't test hosted services, real browsers or physical devices. The result is only for that commit, and doesn't rule out other problems.

The script of that run isn't in the repository. These regression tests are, and they run in CI for every pull request. They cover many of the same checks, but aren't the 163 cases:

- [`passkey_security.test.ts`](https://github.com/auth-ts/auth-ts/blob/14c4b93c1ae59d42f5df0436c586177f82f27fc4/packages/auth/tests/passkey_security.test.ts): keys, browsers, frames, signature counters and synced passkeys.
- [`passkeys.test.ts`](https://github.com/auth-ts/auth-ts/blob/14c4b93c1ae59d42f5df0436c586177f82f27fc4/packages/auth/tests/passkeys.test.ts): algorithms, invalid passkey data and credential protection.
- [`passkey_user_handles.test.ts`](https://github.com/auth-ts/auth-ts/blob/14c4b93c1ae59d42f5df0436c586177f82f27fc4/packages/auth/tests/passkey_user_handles.test.ts): user handles.
- [`postgres_server.test.ts`](https://github.com/auth-ts/auth-ts/blob/14c4b93c1ae59d42f5df0436c586177f82f27fc4/packages/auth/tests/postgres_server.test.ts): requests at the same moment, on a Postgres server.

## Secret and key rotation

If a secret or encryption key is exposed, rotate it immediately:

- **`TOTP_ENCRYPTION_KEY`** (`password.twoFactor.totp.encryptionKey`): generate a new 32+ character secret (`openssl rand -base64 32`) and pass an array with the newest key first (`[newKey, oldKey]`). Stored TOTP keys are re-encrypted under the primary key the next time each account verifies a TOTP code. Keep older keys until affected users have verified a code, or ask affected users to re-enroll.
- **`tokenEncryptionKey`** (`oauth.<provider>.tokenEncryptionKey`): generate a new 32+ character secret (`openssl rand -base64 32`) and pass an array with the newest key first (`[newKey, oldKey]`). Stored OAuth access tokens and retained refresh tokens are re-encrypted under the primary key on token refresh or repeat sign-in.
- **Session JWT key** (`jwt.key`): replace it with a new one and deploy. Don't keep an exposed key in the list. JWTs signed with it stop working on your server right away, and nobody has to sign in again. Give your other apps the new secret, or wait for services that use `/api/auth/jwks.json` to load the new public key. If nothing was exposed, [change it without interruption](https://authts.dev/docs/sessions/jwt#change-the-key).
- **`clientSecret`** (`oauth.<provider>.clientSecret`): rotate the secret at your OAuth provider and update your environment variable. If you have not configured a separate `tokenEncryptionKey`, stored OAuth tokens encrypted with the previous `clientSecret` cannot be decrypted. Signing in again replaces the access token, but the refresh token is only replaced if the provider sends a new one. To keep stored tokens readable while you migrate, set `tokenEncryptionKey` to `[newKey, oldClientSecret]` (the old secret must have at least 32 characters), and remove the old secret once affected accounts have refreshed their tokens or signed in again.

## Incident response and session revocation

Use these server methods during an incident, after verifying that the caller is authorized:

- **Revoke one user's sessions**: call `await auth.deleteUserSessions(userId)` to end all signed-in sessions, pending account changes, and remembered devices for that user. Pair with `allowSignin` if the account must remain locked out.
- **Revoke all sessions across the application**: call `await auth.deleteAllSessions()` to sign every user out everywhere and delete all session-bound verifications and remembered devices.

With the `jwt` option, JWTs that were already created keep working after either call, on your server and in other services. That's for up to `jwt.expirationTime`, 5 minutes by default, or the longest `expirationTime` you pass to `createSessionJWT`. To stop them on your server at once, replace `jwt.key` too, and any other `key` you pass to it.
