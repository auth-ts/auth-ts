# Contributing

## Changing the tables

After you change `packages/auth/src/schema.ts`, run this:

```bash
pnpm update-examples
```

It updates the tables in both examples:

- **Neon** has no migrations. `pnpm dev` runs `drizzle-kit push`.
- **D1** has a single migration, which is replaced each time. This also deletes the example's local database, so stop its dev server first.

Don't add more migrations to the examples. Nothing has been released yet, so there's no old data to migrate.

If `pnpm dev` says a table already exists in the D1 example, someone replaced the migration. Delete your local database and run it again:

```bash
rm -rf examples/tanstack-start-d1/.cloudflare/state/v3/d1
```

https://demo.authts.dev runs the D1 example with its own database, `auth-ts-demo`. After the migration is replaced, its deploy fails until you empty that database.
