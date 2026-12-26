---
"@auth-ts/auth": minor
---

`auth` only has the methods for what you've configured, like the actions of `createAuthClient<typeof auth>()`. With only email codes, your editor lists 18 of the 54.

- Methods that read saved data, such as `getUserPasskeys`, stay while their option has `enabled: false`. Without the option they're gone.
- If your options aren't fully known, such as with the type `AuthOptions`, `auth` keeps every method that might be needed.
- `Auth` is still the type with every method, so a configured `auth` usually doesn't fit `helper(auth: Auth)`. Name the methods the helper needs, such as `Pick<Auth, "getUser">`.
- `ConfiguredAuth<typeof options>` is the type of `auth` for your options, with your provider's user and the names in `applicationActions`. A generic function that passes its options to `createAuth` returns the same.
- An app that emits declarations can now export an `auth` whose `jwt`, `password` or `twoFactor` is a variable with its own type, such as `SessionJWTOptions`.

Only the types changed. The object still has every method when the app runs.
