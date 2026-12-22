---
"@auth-ts/auth": minor
---

Rename `user.image` to `user.picture`, in the database, `auth.getUser`, `auth.getDeviceAuthSessions` and what `getUser` returns in your OAuth providers. The name is the one OpenID Connect uses.

Add `user.updated_at`, which `auth.getUser` returns as `updatedAt`. It starts out the same as `created_at` and moves when auth.ts changes something in the user's row, but not when they sign in. When your own code changes a user, set it in the same query.

If you already have the tables, rename `image` to `picture` instead of creating a new column, and copy `created_at` to `updated_at` for existing users. [The steps](https://authts.dev/docs/database#move-from-image-to-picture) are in the docs.
