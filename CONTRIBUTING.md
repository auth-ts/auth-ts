# Contributing

## Changing the tables

After you change `packages/auth/src/schema.ts`, run this:

```bash
pnpm update-examples
```

It updates the tables in the SQL examples:

- **Neon** has no migrations. `pnpm dev` runs `drizzle-kit push`.
- **D1** has a single migration, which is replaced each time. This also deletes the example's local database, so stop its dev server first.

The MongoDB adapter reads `schema.ts` itself, so it needs no update. It creates new collections and indexes the next time `pnpm dev` runs in the example. It only saves a default in new records, and `createCollections` never changes the ones that exist. A column with a default therefore also needs code that adds the value to them.

A new column has to work for apps that already have users, on the SQL drizzle-kit writes by itself:

- **Make it optional, or give it a default.** Neither database can add a required column without one to a table with rows.
- **Make it unique with an index,** not on the column. SQLite can't add or drop a unique column, so drizzle-kit creates the table again and drops the old one. That deletes every row that refers to it.
- **Make a unique column optional.** With a default, every user would get the same value.
- **Don't let an optional column refer to another table.** SQLite can't drop a column with a foreign key either, so removing the option would do the same.

The `option_migrations` tests turn every option on and off in tables with data, on SQLite, D1 and Postgres, with Drizzle 0.45 and 1.0. They fail if drizzle-kit creates a table again, or if anything disappears that the option didn't save. Add new options to `tests/helpers/option_migrations.ts`, with what they save.

`drizzle_push.test.ts` reads what `drizzle-kit push` would do. On SQLite and D1, version 0.31 takes a default of `false` or `0` for a missing one, and proposes to delete every row before it adds the column. The docs warn about this for users. Don't add a column with such a default to another table without adding it to the warning.

Don't add more migrations to the examples. Nothing has been released yet, so there's no old data to migrate. That changes [after the first release](#testing-upgrades-between-releases).

If `pnpm dev` says a table already exists in the D1 example, someone replaced the migration. Delete your local database and run it again:

```bash
rm -rf examples/tanstack-start-d1/.cloudflare/state/v3/d1
```

## Changing the examples

The D1, Neon and MongoDB examples show the same app, and each can be copied on its own. They share no code, so make every change under `src` in all three. `apps/docs/tests/examples.test.ts` fails if a file is different or missing in one of them:

```bash
pnpm --filter docs test examples
```

If a file has to be different because of the database, add it to `exceptions` in that test:

- **List a single file,** never a directory, and give the reason.
- **Set `text`** if only a few lines are different, with those lines for each app. The rest of the file still has to match.
- **Set `apps`** if only some of the apps have the file.

The test doesn't compare anything outside `src`, such as `package.json` and migrations, or files that Git ignores.

## Adding a database adapter

The rules are in `packages/auth/src/database_adapter.ts` and in [Without SQL](apps/docs/content/docs/database.mdx#without-sql). `packages/auth/src/adapters/mongodb.ts` is a complete one. If yours imports a driver, give it its own path in `exports` and make the driver an optional peer dependency, so other apps don't need it. These tests run on every database, from `packages/auth/tests`:

1. **Create a `TestDatabase`** in `helpers`, like `mongo_database.ts` does. Without SQL, `createDocumentTestDatabase` makes one from your adapter. Each test needs an empty database.
2. **Add it to `cases`** in `database_adapter.test.ts`, for every method and rule.
3. **Add it to `referenceCases`** there too if the database or your adapter checks references. These tests read `schema.ts`, so they also notice a missing default or reference.
4. **Add it to `documentDatabases`** in `databases.test.ts`, or to `databases` if it uses SQL. This runs whole flows, such as signing up and deleting an account.

Then run them with its name:

```bash
pnpm --filter @auth-ts/auth exec vitest run database_adapter databases -t "MongoDB"
```

They don't prove what happens between several connections. Write your own tests for that on a real server, such as those in `mongo_database.test.ts`:

- Two requests write the same record, or use the last attempt of a limit.
- A session is created while its user is deleted.
- A cleanup finds a record that another transaction is writing, or stops halfway.
- The primary changes while requests are saved, with more than one member.
- Queries use an index.

## Testing upgrades between releases

**None of this exists yet.** It starts when the first version of `@auth-ts/auth` is on npm. Until then there's no published schema to upgrade from.

From then on, tests have to prove that an app can update from a published version without losing data. What we have today doesn't do that:

- **The `option_migrations` tests** create both the old and new tables with the current code. They can't notice a change between two releases. Their rows are placeholders, so nobody can sign in with them.
- **The examples and the demo** start again when the tables change. An emptied database says nothing about an upgrade.

### After the first release

Save a baseline of the published version before you change the tables or how anything is saved. Create it with the package from npm, not with `main`, and commit:

- **The version,** its npm integrity hash, the versions of Drizzle and drizzle-kit, and the commands you ran, so anyone can create it again.
- **The config** in `auth.ts`: one with every option, and a small one with only email addresses and passwords. Include default names, and `plural` with `camelCase`.
- **What it generated:** `auth-schema.ts`, the output of `generate --sql`, and the migrations with their `snapshot.json` files.
- **The data,** saved by that version through its own actions, with the made-up passwords, tokens and keys needed to use it. Never copy it from a real database or the demo.

Do the same for every version after it. If one has the same tables and saves everything in the same way, only add its version number to the last baseline.

The saved files and data of a baseline never change. Don't generate it again with newer code, and don't import `src/schema.ts` or anything else current to create the old tables or rows. `pnpm update-examples` must not touch it.

### What to test

Start from each baseline we support and update straight to the current code, including from older versions that skip releases. Cover the same databases as the `option_migrations` tests: SQLite, D1 and Postgres, with each supported version of Drizzle. Use a new database for each test and delete it afterwards.

1. **Create the old database** from the baseline's own SQL, and add its data. It needs several users who sign in in different ways. As far as the config allows, they have:
   - email addresses, phone numbers and usernames
   - passwords, passkeys, connected accounts, two-step methods and recovery codes
   - sessions, pending operations and remembered devices
   - empty optional columns
2. **Add the app's own tables,** with rows that refer to users, sessions and other auth.ts tables, some with `ON DELETE CASCADE` and some with `SET NULL`. Keep foreign keys on.
3. **Update as [the docs](apps/docs/content/docs/database.mdx) say:** `auth-ts generate` with the same config, next to the old `auth-schema.ts` and migrations, then `drizzle-kit generate`, then apply it. Test `drizzle-kit push` where the docs allow it. For apps without Drizzle, run the SQL we tell them to add.
4. **Compare everything:**
   - `generate` didn't need `--allow-removal`.
   - Every row is still there with the same values, in our tables and the app's. Compare the values, not only the number of rows.
   - Every reference still points to the same row.
   - The tables, indexes and foreign keys are the same as in a new app.
5. **Use it with the current code.** Old sessions still work. People can sign in with their old password, passkey, connected account, second step and recovery code, and pending operations can be finished. Set the clock to when the data was saved, or it will have expired.

If a release changes or removes saved data on purpose, list exactly what in the test, and tell users in the changeset. Anything else that is missing or different fails.

### Before each release

Put these tests in `packages/auth/tests`. The required `check` on pull requests runs them there, and so does the Release workflow before it publishes.

- Don't publish a second version until they exist and every published version has a baseline.
- If one fails, fix the schema or the upgrade steps. Don't edit the baseline, skip the test or accept the loss.
- When you add an option, table or column, add it to the data of the next baseline.
- When a new version of Drizzle or another database is supported, add it here too.

We haven't decided how long to support updating from old versions. Until a maintainer does and writes it down here, keep and test every baseline.

## Deploying

Merging to `main` deploys https://authts.dev and https://demo.authts.dev through external deployment hooks outside `.github/workflows/`.

The demo runs the D1 example with its own database, `auth-ts-demo`. If the migration in `examples/tanstack-start-d1/migrations` was replaced, drop every table in that database right before you merge, including `d1_migrations`. The deploy fails otherwise.

## Changing the errors of an action

`Actions` in `packages/auth/src/action_definitions.ts` lists the errors that each action can return. TypeScript refuses one that isn't in the list, but nothing notices when one in the list is never returned. After you add an error to the list, or remove a `return` of one, check each action you changed:

1. **Delete the error** from that action in `Actions`, and run `pnpm --filter @auth-ts/auth typecheck`.
2. **Look for a type error in `src`,** outside `action_definitions.ts`. If there is none, the action never returns it, so leave it out.
3. **If there is one,** follow it to the `return` and check that this action can get there. A function that several actions share can declare more than one of them gets.
4. **Put it back** if it can.

A test run can't answer this. Some errors, such as many of the `conflict` ones, need two requests at the same time, so an error that no test returns can still be right. We don't check this in CI, because it takes a compile for each of the 800 or so errors, and step 3 needs a person.

## Counting database work

After you change how something is saved, compare this with `main`:

```bash
pnpm --filter @auth-ts/auth benchmark
```

It runs the common steps on a local Cloudflare D1, and shows the round trips, statements, and rows read and written of each. It doesn't measure time.

## Supported TypeScript versions

Apps can use TypeScript 5.4 or newer. Older versions don't have `NoInfer`, which our declarations use. TypeScript doesn't publish a list of the versions it supports, so this doesn't follow one.

`packages/auth/tests/typescript/versions.ts` installs the packed package in an empty app with each version. It writes the declarations of that app, then compiles code that only has those, with `exactOptionalPropertyTypes` on and off. The app is in `tests/helpers/consumer_app.ts`. `declarations.test.ts` uses the same one with the version in our `package.json`.

- **Pull requests** test 5.4, 5.9, 6.0 and the version we use.
- **Every week and before each release,** the TypeScript workflow tests the last patch of every version from 5.4. It asks npm for the list, so new ones are included. The nightly build runs every week too, but can't fail the workflow.

To run it yourself:

```bash
pnpm --filter @auth-ts/auth build
pnpm --filter @auth-ts/auth pack --out /tmp/auth.tgz
AUTH_PACKAGE=/tmp/auth.tgz TYPESCRIPT_VERSIONS="5.4 pinned" pnpm --filter @auth-ts/auth test:typescript
```

Leave `TYPESCRIPT_VERSIONS` out for every version, or use `next` for the nightly build.

When you change types:

- **Put the call and the mistake on one line** after `@ts-expect-error`, with `// oxfmt-ignore` if it's too long. Before version 7, TypeScript reports some errors at the call and not at the property.
- **Don't let an interface or `keyof` of ours end up in the declarations of an app.** They can only name what the package exports.

To stop supporting a version, change `oldest` in `versions.ts`, the oldest one in `ci.yml`, this section, the README and the installation guide, and say so in a changeset.

## Supported Node versions

Every pull request runs all tests on Node 26, and a `compatibility` job for 22 and 24:

- It packs the package once, installs that file in an empty app on 22, 24 and 26, generates a schema and signs a user up and in.
- It runs the tests that depend on Node most on 22 and 24: password hashing, passkeys, TOTP, encryption and session JWTs. Add a file to that list in `.github/workflows/ci.yml` if it covers code that uses `node:crypto`, WebAssembly or anything else that differs between versions.

A `mongodb` job runs the MongoDB tests on the oldest driver and the oldest server that the package allows.

The Release workflow runs all of the library's tests on 22, 24 and 26, and publishes nothing unless they pass on each. A change can therefore pass a pull request and still fail on 22 or 24 there.

To use the packed package yourself, pack it on Node 26:

```bash
pnpm --filter @auth-ts/auth build
pnpm --filter @auth-ts/auth pack --out /tmp/auth.tgz
```

Then switch to the version you want to test. It has to be 22.18 or newer, because earlier ones can't load TypeScript by themselves:

```bash
packages/auth/tests/package/run.sh /tmp/auth.tgz
```
