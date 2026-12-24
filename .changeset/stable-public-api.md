---
"@auth-ts/auth": minor
---

Make the public API consistent before the first release.

- Server functions for a feature you never configured no longer fail with a database error. Lists are empty, counts are 0, looking up an item throws `ItemNotFoundError`, and `createPasskeySigninAttempt` tells you to add the `passkey` option.
- Actions that take no values only accept `{}` or nothing. When `action` can be one of several, `values` has to fit all of them, so check which one it is first.
- `createAuth` reports a type error for misspelled options inside another option, such as `password: { enable: false }`.
- It also reports setups that can never work: no way to sign in other than a passkey, an empty `oauth`, the only way to sign in turned off, or an authenticator app as the only second step with no way to send an identity verification code.
- `ActionResult` includes `requestId`, on success and on error.
- `generate` finds a config that calls `createAuth` with type arguments.
