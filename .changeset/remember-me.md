---
"@auth-ts/auth": minor
---

Add `rememberMe` to signing in, signing up, password resets and account recovery. With `false`, the sign-in cookies are session cookies, which browsers usually delete when they close. With `true` or without it, nothing changes.

Pass it to `sign_in`, `start_email_code_signin`, `start_phone_code_signin`, `start_oauth_signin`, `verify_passkey_signin_webauthn_signature`, `start_signup`, `start_password_reset` or `start_account_recovery`. Second steps, redirects, renewals and account switching keep the choice. The session on the server lasts just as long.

`maxAge` in `CookieOptions` is now optional, because `setCookie` gets none for these cookies.

There are no new tables or columns.
