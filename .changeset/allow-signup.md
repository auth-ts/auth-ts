---
"@auth-ts/auth": minor
---

Add `allowSignup` to `createAuth`. Set it to `false` to close sign-up, or pass a function that decides who can create an account. Anyone who isn't allowed gets the error `signup_not_allowed`.
