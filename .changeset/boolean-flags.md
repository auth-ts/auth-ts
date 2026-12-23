---
"@auth-ts/auth": minor
---

Flags are booleans: `twoFactorEnabled` and `passkeyOnly` of a user, and `identityVerified` of a verification. Your own `DatabaseAdapter` gets and returns `true` and `false` instead of `1` and `0`, also in conditions and defaults. So do your own Drizzle queries. Postgres stores them as `BOOLEAN`. SQLite and Cloudflare D1 store `0` and `1`.

If you already have the tables, create them again.
