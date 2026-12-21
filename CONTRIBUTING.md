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
