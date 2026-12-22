---
"@auth-ts/auth": minor
---

Add `session.accountSwitching`. It's off by default. With `true`, a browser can be signed in to up to five accounts at once, and signing in again adds an account instead of replacing the current one.

- `auth.getDeviceAuthSessions(request)` lists the accounts signed in on the browser.
- `switch_account` makes another one active, if `allowSignin` allows it.
- `sign_out` takes an optional `authSessionId` to sign out one of them, and `sign_out_all_accounts` signs out all of them.
- `createAuthClient` takes `getAuthSessionId`, so a page that still shows another account can't change the active one.

There are no new tables or columns.
