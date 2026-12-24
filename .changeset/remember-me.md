---
"@auth-ts/auth": minor
---

Add `rememberMe` to signing in. With `false`, the browser deletes the sign-in cookies when it closes. With `true` or without it, nothing changes.

Pass it to `sign_in`, `start_email_code_signin`, `start_phone_code_signin`, `start_oauth_signin` or `verify_passkey_signin_webauthn_signature`. Second steps, redirects, renewals and account switching keep the choice. The session on the server lasts just as long.

`maxAge` in `CookieOptions` is now optional, because `setCookie` gets none for these cookies.

There are no new tables or columns.
