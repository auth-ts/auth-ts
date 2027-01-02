# Next.js App Router

A small app with email codes, SQLite and TypeScript, for the Node.js runtime. [The guide](https://authts.dev/docs/nextjs) explains every file, and shows the same code.

The other examples have every sign-in method and account settings. This one only signs people up, in and out, and saves their name.

## Run it

You need Node.js 24.6 or newer. Install and build from the root of the repository:

```bash
pnpm install
```

```bash
pnpm --filter @auth-ts/auth build
```

Then, in this folder, create the tables in `auth.sqlite`:

```bash
pnpm exec drizzle-kit migrate
```

```bash
pnpm dev
```

Open `http://localhost:3000/sign-up`. Codes are printed in the terminal.

`pnpm build` and `pnpm start` run the built app.

## Before you deploy

- Send real codes in `src/lib/auth.ts`. The example only prints them.
- Set `APP_ORIGIN` to the address that people open, such as `https://example.com`.
- Use [another database](https://authts.dev/docs/installation#connect-your-database) if your host doesn't keep files.
