# Apps from the configurator

These tests build the apps that the configurator describes, and sign in to them in Chrome. They copy its files, run its commands as they are, and use the packed package.

`starter` has the files that `@tanstack/cli` 0.73.10 wrote, which the first command of a new app runs:

```sh
pnpm dlx @tanstack/cli@0.73.10 create my-app --blank --package-manager pnpm --no-git --no-intent --no-toolchain --no-install
```

It only has the ones that the app needs, and its `.gitignore` has no dot, because Git would use it here. Only change these files by copying a newer version.

Run them from the workspace root, on a computer with Chrome:

```sh
pnpm --filter @auth-ts/auth build
pnpm --filter docs build
pnpm --filter docs test:apps
```

- **`existing_*`** start from an app with its own tables, migrations and rows. They read the SQL of each new migration before they apply it, and stop if it does more than add the tables of auth.ts. Then they check that nothing of the app has changed.
- **`configurator`** tests the built page itself, such as its clipboard and keyboard.
- **`nextjs`** and **`nextjs_requests`** build a copy of the [Next.js example](../../../../examples/nextjs-app-router), and sign in to it. Its packages come from the example, so that's where their versions are.
- **`nextjs_update_schema`** runs the `update-schema` command of that example, which deletes files, in copies with files that it has to keep.
- **`d1_update_schema`** does the same for the [D1 example](../../../../examples/tanstack-start-d1), with a user in its local database.
- **The others** each follow one setup from an empty folder to a signed-in page.

Without `AUTH_POSTGRES_URL`, the tests on Postgres are skipped. It's a server where the user can create databases, such as `postgresql://postgres@127.0.0.1:5432/postgres`.

`offline.mjs` answers for Google, GitHub and Have I Been Pwned, and refuses everything else, so no test needs the internet or a secret. It can't reach into a Worker, so don't use providers or passwords in the tests of D1.

Each run makes its own folder, `.apps/run-*` at the workspace root, for the packed package and its apps. It only deletes that one, so several runs can go on at the same time, and nothing else in `.apps` is touched. Set `KEEP_APPS=1` to look at the apps afterwards. The run then says where they are, and you delete them yourself. A run that is killed also leaves its folder.
