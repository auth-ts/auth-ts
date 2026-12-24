---
"@auth-ts/auth": minor
---

Add OWASP ASVS 5.0.0 configuration options and incident-response controls:

- Add optional `session.maxAge` (whole integer `2..3153600000`, `>= session.expiresIn`, unlimited by default) to cap the total lifetime of a session from creation even while active.
- Add `cookies: { prefix, domain }`. `prefix` is your own name for the cookies, such as `myapp` for `__Host-myapp_auth_session_token`, so several apps can share a host. **Compatibility note:** `domain` replaces `cookieDomain`, which is removed.
- Start cookie names with `__Host-` on HTTPS, or with `__Secure-` when `cookies.domain` is set. **Compatibility note:** this renames the cookies on HTTPS, so people can have to sign in again. Their old sessions aren't deleted. Behind a proxy, `X-Forwarded-Proto` or `origin` now has to be right for people to stay signed in.
- Add optional `password.validate` (`ValidatePassword`) callback receiving `{ password, emailAddress, phoneNumber, username, request }` for context-specific password checks. Returning `false` returns `"weak_password"`; throwing logs `action_internal_error` and returns `"unexpected_error"`.
- Add `auth.deleteAllAuthSessions()` to sign every user out everywhere and delete all session-bound verifications and remembered devices during incident response.

Harden authentication, HTTP responses, outbound requests and logging:

- Support printable Unicode passwords (10–100 UTF-16 code units, no leading or trailing space, rejecting ASCII/C1 control characters `< 0x20`, `0x7f..0x9f` and lone surrogates `0xd800..0xdfff`).
- Set built-in security headers from `auth.handleRequest`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (non-204), `Cache-Control: no-cache, no-store, must-revalidate` (non-204) and `Clear-Site-Data: "cache"` on successful `sign_out`, `sign_out_all_devices`, `sign_out_all_accounts` and `confirm_account_deletion`.
- Pass `redirect: "manual"` on outbound `fetch()` calls (`api.pwnedpasswords.com` and OAuth token endpoints).
- Reject duplicate `state`, `code` and `error` query parameters on OAuth callbacks, enforce `expires_in` bounds on token responses, throw when a refreshed token has already expired and validate `OAuthUser` fields returned by `getUser`. **Compatibility note:** custom `getUser` callbacks returning a non-empty `picture` must now return an absolute `http://` or `https://` URL without ASCII control characters (relative paths and other schemes are rejected), and `label` must not contain ASCII control characters.
- Emit structured `request_rejected` log events gated by `logs.actionResult`, escape JSONL line separators (`\r`, `\n`, `\u2028`, `\u2029`) in log output and strip structured `params` properties from Drizzle and `AuthDatabase` errors before logging or throwing (error messages and stacks are preserved, so driver and callback authors must keep secrets out of exception messages).
- Guard emailed and texted 2FA codes, and the pending TOTP key while an authenticator app is being set up, with compare-and-swap checks, and harden WebAuthn Ed25519 and RSA public key validation.
- Check more settings when `createAuth` runs. **Compatibility note:** a `cookies.domain` that isn't a valid domain name (including `""`) and a `password.twoFactor.totp.encryptionKey` that is an empty array, or has a key that isn't a string, now throw an error. Leave `domain` out if you don't need it.
