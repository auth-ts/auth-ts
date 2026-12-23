---
"@auth-ts/auth": minor
---

Flags are booleans: `twoFactorEnabled` and `passkeyOnly` of a user, and `identityVerified` of a verification. Your own `DatabaseAdapter` gets and returns `true` and `false` instead of `1` and `0`, also in conditions and defaults. Postgres stores them as `BOOLEAN`. SQLite and Cloudflare D1 still store `0` and `1`.

If you already have the tables, generate your Drizzle schema again. Your own Drizzle queries then read and write these columns as booleans.

On SQLite and D1 the tables stay the same, so there is no migration.

On Postgres, drizzle-kit can't convert these columns by itself: its migration fails and changes nothing. Stop the old version, then run this before you deploy the new one. The two can't run at the same time: with some drivers, the old version saves `false` instead of `true` in the new columns, without an error. The SQL keeps every row. Run both statements in one transaction, as drizzle-kit does. Leave out the columns you don't have. With `plural` or `camelCase`, use your own names, such as `"users"` and `"twoFactorEnabled"`, and keep the double quotes. If you use `drizzle-kit generate`, put it in the new migration in place of the SQL for these columns.

```sql
ALTER TABLE "user"
  ALTER COLUMN "two_factor_enabled" DROP DEFAULT,
  ALTER COLUMN "two_factor_enabled" TYPE boolean USING "two_factor_enabled" <> 0,
  ALTER COLUMN "two_factor_enabled" SET DEFAULT false,
  ALTER COLUMN "passkey_only" DROP DEFAULT,
  ALTER COLUMN "passkey_only" TYPE boolean USING "passkey_only" <> 0,
  ALTER COLUMN "passkey_only" SET DEFAULT false;

ALTER TABLE "verification"
  ALTER COLUMN "identity_verified" DROP DEFAULT,
  ALTER COLUMN "identity_verified" TYPE boolean USING "identity_verified" <> 0,
  ALTER COLUMN "identity_verified" SET DEFAULT false;
```
