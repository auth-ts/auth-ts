---
"@auth-ts/auth": minor
---

`database` also takes your own `DatabaseAdapter`, for a database without SQL. Drizzle works as before. `createAuthDatabase` takes `query` and `transaction`, without `execute`. In a transaction, only writes with `result: "count"` return how many records they changed.

Limits now count attempts and start again once there were none for a while, instead of giving one back at a time. Most allow 5 until 5 minutes without one. Texts to someone without an account allow 3 until an hour without one, and so do codes from an app and texted codes for the second step. An IP address can ask for 6 texts, until 45 minutes without one. Emails to someone without an account still allow 5, then 1 more every 30 minutes. Each attempt takes one write. In `rate_limit`, `count` and `last_request` replace `token_count` and `last_refilled_at`.

If you already have the tables, create them again.
