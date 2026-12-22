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

`option_migrations.test.ts` turns every option on and off in tables with data. Add new options to it.

Don't add more migrations to the examples. Nothing has been released yet, so there's no old data to migrate.

If `pnpm dev` says a table already exists in the D1 example, someone replaced the migration. Delete your local database and run it again:

```bash
rm -rf examples/tanstack-start-d1/.cloudflare/state/v3/d1
```

If `pnpm dev` can't add a required column in the Neon example, your database has users from before that column. It's only a test database, so empty it and run it again.

https://demo.authts.dev runs the D1 example with its own database, `auth-ts-demo`. After the migration is replaced, its deploy fails until you empty that database.
