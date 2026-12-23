---
"@auth-ts/auth": minor
---

`database` also takes your own `DatabaseAdapter`, for a database without SQL. Drizzle works as before. `createAuthDatabase` takes `query` and `transaction`, without `execute`.

Limits now count attempts and start again once there were none for a while, instead of giving one back at a time. Most allow 5 until 5 minutes without one. Emails and texts to someone without an account, and codes for the second step, allow 2 until an hour without one. Each attempt takes one write. In `rate_limit`, `count` and `last_request` replace `token_count` and `last_refilled_at`.

If you already have the tables, create them again.
