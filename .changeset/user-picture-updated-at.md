---
"@auth-ts/auth": minor
---

Rename `user.image` to `user.picture`, in the database, `auth.getUser`, `auth.getDeviceAuthSessions` and what `getUser` returns in your OAuth providers. The name is the one OpenID Connect uses.

Add `user.updated_at`, which `auth.getUser` returns as `updatedAt`. It starts out the same as `created_at` and moves when auth.ts changes something in the user's row, but not when they sign in. When your own code changes a user, set it in the same query.

Turning an option on or off no longer deletes data on SQLite and D1. Adding or removing `username`, `phoneNumber` or the email address made drizzle-kit create the `user` table again, which deleted every session, passkey and connected account. Every unique column is now unique through an index, on Postgres too. `generate` also refuses to change `plural` or `camelCase` without `--allow-removal`, because that would replace your tables with empty ones.

If you already have the tables, rename `image` to `picture` instead of creating a new column, and copy `created_at` to `updated_at` for existing users. With Drizzle 1.0 on SQLite or D1, don't apply the migration drizzle-kit writes for this. `generate` stops and tells you when your schema still has `image`. [The steps](https://authts.dev/docs/database#move-from-image-to-picture) are in the docs.
