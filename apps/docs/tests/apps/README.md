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

- **`existing_*`** start from an app with its own tables, migrations and rows. They fail if the recommended steps would change any of those.
- **`configurator`** tests the built page itself, such as its clipboard and keyboard.
- **The others** each follow one setup from an empty folder to a signed-in page.

Without `AUTH_POSTGRES_URL`, the tests on Postgres are skipped. It's a server where the user can create databases, such as `postgresql://postgres@127.0.0.1:5432/postgres`.

`offline.mjs` answers for Google, GitHub and Have I Been Pwned, and refuses everything else, so no test needs the internet or a secret. It can't reach into a Worker, so don't use providers or passwords in the tests of D1. Each app is in `.apps` at the workspace root, which is deleted afterwards. Set `KEEP_APPS=1` to look at them.
