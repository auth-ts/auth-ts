# Security Policy

## Reporting a vulnerability

Do **not** open a public GitHub issue for security vulnerabilities.

Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/auth-ts/auth-ts/security/advisories/new). Include:

- A description of the vulnerability and its security impact
- Minimal steps to reproduce or a proof of concept
- Affected package versions and configuration options (for example, database dialect, sign-in methods, or proxy setup)
- Any suggested remediation, if known

## Supported versions

Security fixes are provided for the latest minor release of `@auth-ts/auth`.

| Version              | Supported |
| -------------------- | --------- |
| Latest minor release | Yes       |
| Earlier releases     | No        |

## Response timelines and remediation SLAs

We aim to acknowledge private reports and remediate confirmed vulnerabilities in `@auth-ts/auth` and its production dependencies within the following timeframes:

| Severity | Triage response | Target patch release |
| -------- | --------------- | -------------------- |
| Critical | 48 hours        | 7 days               |
| High     | 72 hours        | 14 days              |
| Medium   | 7 days          | 30 days              |
| Low      | Best effort     | 90 days              |

Please allow time for a fix and coordinated disclosure before publishing details.

## Secret and key rotation

If a secret or encryption key is exposed, rotate it immediately:

- **`TOTP_ENCRYPTION_KEY`** (`password.twoFactor.totp.encryptionKey`): generate a new 32+ character secret (`openssl rand -base64 32`) and pass an array with the newest key first (`[newKey, oldKey]`). Stored TOTP keys are re-encrypted under the primary key the next time each account verifies a TOTP code. Keep older keys until affected users have verified a code, or ask affected users to re-enroll.
- **`tokenEncryptionKey`** (`oauth.<provider>.tokenEncryptionKey`): generate a new 32+ character secret (`openssl rand -base64 32`) and pass an array with the newest key first (`[newKey, oldKey]`). Stored OAuth access tokens and retained refresh tokens are re-encrypted under the primary key on token refresh or repeat sign-in.
- **`clientSecret`** (`oauth.<provider>.clientSecret`): rotate the secret at your OAuth provider and update your environment variable. If you have not configured a separate `tokenEncryptionKey`, stored OAuth tokens encrypted with the previous `clientSecret` cannot be decrypted. Signing in again replaces the access token, but the refresh token is only replaced if the provider sends a new one. To keep stored tokens readable while you migrate, set `tokenEncryptionKey` to `[newKey, oldClientSecret]` (the old secret must have at least 32 characters), and remove the old secret once affected accounts have refreshed their tokens or signed in again.

## Incident response and session revocation

Use these server methods during an incident, after verifying that the caller is authorized:

- **Revoke one user's sessions**: call `await auth.deleteUserAuthSessions(userId)` to end all signed-in sessions, pending account changes, and remembered devices for that user. Pair with `allowSignin` if the account must remain locked out.
- **Revoke all sessions across the application**: call `await auth.deleteAllAuthSessions()` to sign every user out everywhere and delete all session-bound verifications and remembered devices.
