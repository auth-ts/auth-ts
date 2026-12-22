---
"@auth-ts/auth": minor
---

Use `createAuthClient<typeof auth>()` with a type-only import of your server to narrow action suggestions to configured methods. Both typed and untyped clients now include action descriptions in signature help. The narrowed client also only accepts the email address, phone number or username your app is set up for.
