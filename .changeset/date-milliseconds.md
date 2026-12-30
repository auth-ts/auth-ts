---
"@auth-ts/auth": minor
---

Dates now have milliseconds, and are a `Date` wherever you use them:

- **SQLite and D1** save milliseconds, with `mode: "timestamp_ms"` in Drizzle.
- **Postgres** saves `TIMESTAMPTZ(3)`, and **MongoDB** saves BSON dates.
- **Your own adapter** gets a `Date`, and returns one.
- **Your own queries** need a `Date` too, such as `gt(session.expiresAt, new Date())`.

`verification` and `oauth_account` have a new `updated_at`. `reset_at` in `rate_limit` is still a number of milliseconds, and JWTs still have whole seconds.

**This changes how existing databases are read.** If you used auth.ts from the repository before the first release, generating the schema doesn't convert your data. On SQLite and D1 there is no error, and old sessions are treated as expired and deleted. Start with an empty database, or stop your app and [convert the dates](https://authts.dev/docs/database#convert-dates-in-whole-seconds) before you deploy.
