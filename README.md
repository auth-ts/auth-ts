# auth.ts

Sign-up, sign-in and account management for TypeScript apps, running on your own server and database. `@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

- Sign in with a password, an emailed code or a passkey
- Email verification and password reset
- Identity checks before changing an email address, managing passkeys or deleting an account
- Works with SQLite databases, such as Cloudflare D1

## Install

```bash
pnpm add @auth-ts/auth
```

## Set up TanStack Start

This guide uses TanStack Start with React on Cloudflare Workers and D1. The finished app is in [`examples/tanstack-start-d1`](examples/tanstack-start-d1).

### 1. Add Cloudflare

```bash
pnpm add -D cf @cloudflare/vite-plugin
```

`cloudflare.config.ts`

```ts
import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "my-app",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ name: "my-app" }),
    },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })],
  },
});
```

`vite.config.ts`

```ts
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), viteReact()],
});
```

In `tsconfig.json`, add `.cloudflare/types` to `include`, and `vite/client` to `types`.

### 2. Connect the database

Copy [`src/lib/database.ts`](examples/tanstack-start-d1/src/lib/database.ts) from the example. It connects D1 to auth.ts and creates the tables the first time it runs.

### 3. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth";
import { database } from "./database";

export const auth = createAuth({
  database,
  clientIPAddressHeader: "CF-Connecting-IP",
  requestIdHeader: "CF-Ray",
});
```

### 4. Handle requests

`src/server.ts`

```ts
import handler from "@tanstack/react-start/server-entry";
import { auth } from "./lib/auth";

export default {
  async fetch(request: Request): Promise<Response> {
    return (await auth.handleRequest(request)) ?? handler.fetch(request);
  },
  async scheduled(): Promise<void> {
    await auth.clearData();
  },
};
```

`handleRequest` answers `POST /action` and returns `null` for everything else. `clearData` deletes expired rows once a day.

### 5. Add the pages

Copy these from the example into your app:

- [`src/routes`](examples/tanstack-start-d1/src/routes): the sign-up, sign-in and account pages
- [`src/lib`](examples/tanstack-start-d1/src/lib): the helpers they use. Keep your own `auth.ts` from step 3.
- [`src/styles`](examples/tanstack-start-d1/src/styles): their CSS
- [`src/router.tsx`](examples/tanstack-start-d1/src/router.tsx): the error and not-found pages

You can change the markup and styles, but keep the paths. auth.ts redirects to them.

### 6. Run it

```bash
pnpm vite dev
```

Open `/sign-up` and create an account. Emails are printed in the terminal, including the codes.

## Send emails

Pass `sendEmail` to send real emails with any provider:

```ts
export const auth = createAuth({
  database,
  sendEmail: async (toEmailAddress, subject, body) => {
    // Call your email provider here.
  },
});
```

## Get the signed-in user

`auth.pages.account` returns the user, or redirects to `/sign-in`:

```tsx
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { auth } from "../lib/auth";
import { resolvePage } from "../lib/page";

const loadPage = createServerFn().handler(async () =>
  resolvePage(await auth.pages.account(getRequest())),
);

export const Route = createFileRoute("/dashboard")({
  loader: () => loadPage(),
  component: DashboardPage,
});

function DashboardPage() {
  const { userEmailAddress } = Route.useLoaderData();
  return <h1>Signed in as {userEmailAddress}</h1>;
}
```

## Options

| Option                  | Default                 | What it does                                     |
| ----------------------- | ----------------------- | ------------------------------------------------ |
| `database`              | Required                | Runs the SQL. See step 2.                        |
| `sendEmail`             | Prints to the terminal  | Sends an email.                                  |
| `origin`                | The request's origin    | Your app's URL. Passkeys are tied to its domain. |
| `clientIPAddressHeader` | `X-Real-IP`             | The header with the visitor's IP address.        |
| `requestIdHeader`       | `X-Railway-Request-Id`  | The header with the request ID.                  |
| `logs`                  | Errors and cleanup runs | Which events are logged.                         |

## License

`@auth-ts/auth` and the example are based on Pilcrow's MIT-licensed code. See [`packages/auth/LICENSE`](packages/auth/LICENSE) and [`examples/tanstack-start-d1/LICENSE`](examples/tanstack-start-d1/LICENSE). Everything else is under the [Apache License 2.0](LICENSE).
