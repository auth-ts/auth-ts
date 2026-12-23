# Deploying

Merging to `main` deploys https://authts.dev and https://demo.authts.dev through external deployment hooks outside `.github/workflows/`.

If a pull request replaces the migration in `examples/tanstack-start-d1/migrations`, empty the demo's database right before you merge. Its deploy fails otherwise.

- The database is `auth-ts-demo`. Its ID is in `examples/tanstack-start-d1/cloudflare.config.ts`.
- Run `cf d1 query <id> --sql "..."` in that folder. Set `CLOUDFLARE_ACCOUNT_ID` to the Auth.ts account first, because `cf` can't choose one.
- Look at what's in it, then drop every table, including `d1_migrations`. The deploy creates them again.
