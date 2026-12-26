---
"@auth-ts/auth": minor
---

Say why an action was refused in the terminal during development, such as `sign_in was refused because password isn't turned on`. This needs `NODE_ENV` to be `development`, and production stays silent. Set `logs: { actionResult: false }` to turn it off.

If `sendIdentityVerificationEmailCode` or `sendIdentityVerificationPhoneCode` is missing next to `passkey`, `signinCode` or `oauth`, the type error now names it. Without TypeScript, `createAuth` throws instead of failing when a user asks for the code.
