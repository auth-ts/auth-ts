---
"@auth-ts/auth": minor
---

Keep every unfinished operation in one `verification` table. The largest schema goes from 31 tables to 8, and an app with email addresses and passwords has 4. Signed-in sessions are in `session` instead of `auth_session`, and `totp_credential.encrypted_key` is now `key`. Actions, options, functions, cookies and error codes stay the same.

If you already have the tables, create them again. When you migrate, rename `auth_session` to `session` and `encrypted_key` to `key` to keep people signed in and their authenticator apps working. The tables for unfinished operations can be dropped. Anyone in the middle of one has to start it again.
