---
"@auth-ts/auth": minor
---

Add `session: { expiresIn, updateAge }` to `createAuth`, both in seconds. They set how long a signed-in session lasts and how often it's extended. The defaults are still 7 days and an hour.
