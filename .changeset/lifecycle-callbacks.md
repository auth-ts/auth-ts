---
"@auth-ts/auth": minor
---

Add `allowSignin` to `createAuth`. Set it to `false` to close sign-in, or pass a function that decides who can sign in to an existing account, for example to suspend someone. Anyone who isn't allowed gets the error `signin_not_allowed`.

Add `onSignup`, `onSignin` and `onAccountDeleted`, which run your own code after an account is created, signed in to or deleted. All of these functions get the `request`, and so does `allowSignup`.
