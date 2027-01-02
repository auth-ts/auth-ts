# TanStack Start with Cloudflare D1

An app with every sign-in method and account settings, on Cloudflare Workers and D1. It's also the [live demo](https://demo.authts.dev). The same app is there for [Neon](../tanstack-start-neon) and [MongoDB](../tanstack-start-mongodb).

## Run it

Install and build from the root of the repository:

```bash
pnpm install
```

```bash
pnpm --filter @auth-ts/auth build
```

Then, in this folder:

```bash
cp .env.example .env
```

```bash
pnpm dev
```

Codes are printed in the terminal. `pnpm dev` runs `pnpm migrate` first, which creates the tables in a local database.

## Reset the local database

If `pnpm dev` says a table already exists, the migration was replaced after it created your local database. Stop the dev server, and delete the database with everything in it:

```bash
pnpm reset-database
```

`pnpm dev` then creates it again. It keeps the migration, and refuses for the [same reasons](#replace-the-migration) as `pnpm update-schema`, such as another migration, which could have rows in this database.

## Replace the migration

`pnpm update-schema` is for work on auth.ts itself, and `pnpm update-examples` in the root runs it too. Don't use it in your own app, because it starts again with an empty database. Stop the dev server first. It deletes:

- **The generated migration,** which is `migration.sql` and `snapshot.json` in `migrations/<timestamp>_auth`.
- **The local D1 database** with the ID `00000000-0000-4000-8000-000000000000`, and everything in it. It's in `.cloudflare/state/v3/d1`.

Then it writes `src/lib/auth-schema.ts` and a new migration. `pnpm dev` creates the database again.

It checks everything first, and deletes nothing if `migrations` or the folder of the local database has anything else in it. That can be another migration with any name, a file of yours, a backup, a database with another ID, a symlink or a locked file. The message says what to move. It never touches a deployed database.
