---
"@auth-ts/auth": minor
---

Add OWASP ASVS 5.0.0 configuration options and incident-response controls:

- Add optional `session.maxAge` (whole integer `2..3153600000`, `>= session.expiresIn`, unlimited by default) to cap the total lifetime of a session from creation even while active.
- Add optional `cookiePrefix` (`false` by default) to prefix cookie names with `__Host-` (or `__Secure-` when `cookieDomain` is set) on HTTPS requests.
- Add optional `password.validate` (`ValidatePassword`) callback receiving `{ password, emailAddress, phoneNumber, username, request }` for context-specific password checks. Returning `false` returns `"weak_password"`; throwing logs `action_internal_error` and returns `"unexpected_error"`.
- Add `auth.deleteAllAuthSessions()` to sign every user out everywhere and delete all session-bound verifications and remembered devices during incident response.

Harden authentication, HTTP responses, outbound requests and logging:

- Support printable Unicode passwords (10–100 UTF-16 code units, no leading or trailing space, rejecting ASCII/C1 control characters `< 0x20`, `0x7f..0x9f` and lone surrogates `0xd800..0xdfff`).
- Set built-in security headers from `auth.handleRequest`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (non-204), `Cache-Control: no-cache, no-store, must-revalidate` (non-204) and `Clear-Site-Data: "cache"` on successful `sign_out`, `sign_out_all_devices`, `sign_out_all_accounts` and `confirm_account_deletion`.
- Pass `redirect: "error"` on outbound `fetch()` calls (`api.pwnedpasswords.com` and OAuth token endpoints).
- Reject duplicate `state`, `code` and `error` query parameters on OAuth callbacks, enforce `expires_in` bounds on token responses and validate `OAuthUser` fields returned by `getUser`.
- Emit structured `request_rejected` log events gated by `logs.actionResult`, escape JSONL line separators (`\r`, `\n`, `\u2028`, `\u2029`) in log output and redact SQL query parameters in `AuthDatabase` errors.
- Guard 2FA `codeHash` verification and TOTP key re-encryption with compare-and-swap checks, and harden WebAuthn Ed25519 and RSA public key validation.
