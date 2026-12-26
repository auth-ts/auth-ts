---
"@auth-ts/auth": minor
---

`auth` only has the methods for what you've configured, like the actions of `createAuthClient<typeof auth>()`. With only email codes, your editor lists 17 of the 54.

- Methods that read saved data, such as `getUserPasskeys`, stay while their option has `enabled: false`. Without the option they're gone.
- If your options aren't fully known, such as with the type `AuthOptions`, `auth` keeps every method that might be needed.
- `Auth` is still the type with every method, so a configured `auth` usually doesn't fit `helper(auth: Auth)`. Name the methods the helper needs, such as `Pick<Auth, "getUser">`.

Only the types changed. The object still has every method when the app runs.
