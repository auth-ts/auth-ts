---
"@auth-ts/auth": minor
---

Flags are booleans: `twoFactorEnabled` and `passkeyOnly` of a user, and `identityVerified` of a verification. Your own `DatabaseAdapter` gets and returns `true` and `false` instead of `1` and `0`, also in conditions and defaults. Your own Drizzle queries get them too, but with `drizzle-orm/sqlite-proxy` on Drizzle 1.0 only if you pass its `codecs`. Postgres stores them as `BOOLEAN`. SQLite and Cloudflare D1 store `0` and `1`.

If you already have the tables, create them again.
