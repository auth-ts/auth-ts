---
"@auth-ts/auth": patch
---

`auth-ts generate` works when `origin`, `trustedOrigins`, `cookies`, `session`, `jwt`, a provider's `tokenEncryptionKey` or the `encryptionKey` for authenticator apps comes from the `env` of `cloudflare:workers`. It used to stop with an error such as "must have at least 32 characters".
