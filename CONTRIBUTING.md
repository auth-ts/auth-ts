# Contributing

## Changing the tables

After you change `packages/auth/src/schema.ts`, run this:

```bash
pnpm update-examples
```

It updates the tables in both examples:

- **Neon** has no migrations. `pnpm dev` runs `drizzle-kit push`.
- **D1** has a single migration, which is replaced each time. This also deletes the example's local database, so stop its dev server first.

A new column has to work for apps that already have users, on the SQL drizzle-kit writes by itself:

- **Make it optional, or give it a default.** Neither database can add a required column without one to a table with rows.
- **Make it unique with an index,** not on the column. SQLite can't add or drop a unique column, so drizzle-kit creates the table again and drops the old one. That deletes every row that refers to it.
- **Make a unique column optional.** With a default, every user would get the same value.
- **Don't let an optional column refer to another table.** SQLite can't drop a column with a foreign key either, so removing the option would do the same.

The `option_migrations` tests turn every option on and off in tables with data, on SQLite, D1 and Postgres, with Drizzle 0.45 and 1.0. They fail if drizzle-kit creates a table again, or if anything disappears that the option didn't save. Add new options to `tests/helpers/option_migrations.ts`, with what they save.

`drizzle_push.test.ts` reads what `drizzle-kit push` would do. On SQLite and D1, version 0.31 takes a default of `false` or `0` for a missing one, and proposes to delete every row before it adds the column. The docs warn about this for users. Don't add a column with such a default to another table without adding it to the warning.

Don't add more migrations to the examples. Nothing has been released yet, so there's no old data to migrate.

If `pnpm dev` says a table already exists in the D1 example, someone replaced the migration. Delete your local database and run it again:

```bash
rm -rf examples/tanstack-start-d1/.cloudflare/state/v3/d1
```

## Deploying

Merging to `main` deploys https://authts.dev and https://demo.authts.dev through external deployment hooks outside `.github/workflows/`.

The demo runs the D1 example with its own database, `auth-ts-demo`. If the migration in `examples/tanstack-start-d1/migrations` was replaced, drop every table in that database right before you merge, including `d1_migrations`. The deploy fails otherwise.

## Counting database work

After you change how something is saved, compare this with `main`:

```bash
pnpm --filter @auth-ts/auth benchmark
```

It runs the common steps on a local Cloudflare D1, and shows the round trips, statements, and rows read and written of each. It doesn't measure time.
