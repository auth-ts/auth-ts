---
"@auth-ts/auth": minor
---

Require server-issued challenges and `webauthnClientDataJSON` during passkey registration across sign-up, account settings and account recovery:

- `set_signup_passkey_webauthn_credential`, `set_passkey_registration_passkey_webauthn_credential` and `set_account_recovery_passkey_webauthn_credential` now require `webauthnClientDataJSON` and validate `type` (`"webauthn.create"`), `origin`, `challenge` and `crossOrigin !== true`, returning `invalid_webauthn_client_data_json` when invalid.
- `SignupSession`, `PasskeyRegistrationSession` and `AccountRecoverySession` now expose `passkeyRegistrationChallenge`. Load it on the server with `validateRequestSignupSessionToken`, `validateRequestPasskeyRegistrationSessionToken` or `validateRequestAccountRecoverySessionToken` and pass it to `navigator.credentials.create` instead of `new Uint8Array(0)`. Account recovery rotates the challenge whenever a credential is set or replaced.
- Reject zero-length WebAuthn credential IDs and malformed CBOR authenticator extensions.

Add new configuration options and rate limits:

- Add optional `origin` to `createAuth` to fix the public origin used for OAuth callbacks, fallback origin and `Secure` cookies instead of deriving it from `Host` and `X-Forwarded-Proto`.
- Add optional `tokenEncryptionKey` (a string of at least 32 characters, or an array for rotation) to OAuth providers to encrypt stored OAuth tokens with provider-bound AES-256-GCM authenticated encryption independently of `clientSecret`, re-encrypting retained refresh tokens on refresh and repeat sign-in.
- Rate-limit `start_passkey_signin` and `start_oauth_signin` to 20 attempts per 5 minutes per client IP address (`passkeySigninClientIPAddressRateLimit`, `oauthSigninClientIPAddressRateLimit`), adding `rate_limited` to their error codes.
- Tighten all 6-digit SMS and TOTP verification and registration limits (`phoneNumberVerificationRateLimit`, `userPhoneCodeVerificationAuthenticationRateLimit`, `userPasswordResetPhoneCodeVerificationRateLimit`, `userTwoFactorCodeVerificationRateLimit`, `userTwoFactorRegistrationCodeVerificationRateLimit`) to 3 attempts per 60 minutes with automatic reset on success for built-in limiters, while keeping 8-character emailed two-step registration codes on a separate 5 attempts / 5 minutes counter (`userTwoFactorRegistrationEmailCodeVerificationRateLimit`). Normalize IPv4-mapped IPv6 addresses to their canonical IPv4 address for IP rate-limit keys.

Harden database operations and error handling:

- Redact SQL query parameters from Drizzle driver errors before logging or throwing, preserving error codes across nested and cyclic causes.
- Explicitly delete all child rows during account deletion so cleanup is complete even when database foreign keys are disabled.
- Guard identity verification completion against concurrent revocation or replacement of the verifying method.
- Without `accountSwitching`, signing in over another session also deletes that session, so a slow response can't bring it back.
