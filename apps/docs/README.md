# authts.dev

Run these commands from the workspace root with Node 26 and the repository’s pinned pnpm version.

```sh
pnpm install --frozen-lockfile
pnpm --filter docs dev
```

The dev server listens on port 3018. The homepage demo uses an in-memory response and never sends messages. Search runs in the browser.

## Content and generation

Edit the guides in `content/docs` and order them with the adjacent `meta.json` files. The walkthrough paths live in `src/lib/flows.ts`. Each one references real routes in the TanStack Start D1 example.

Before dev and build, `scripts/generate.ts` reads action and server types, signature help, method gates, the schema generator and example routes. It writes the reference pages, provider snippets and source examples into ignored directories. Run `pnpm --filter docs generate` after changing those inputs. A new action needs a description in `packages/auth/src/action_hints.ts`, a place in a flow and messages for any new errors in `src/lib/messages.ts`.

## Build and check

```sh
pnpm --filter docs build
pnpm --filter docs typecheck
pnpm --filter docs test
pnpm --filter docs deploy:check
```

TanStack Start prerenders each route and both JSON indexes. The build checks local links and search coverage and writes a sitemap, a robots file and cache headers for the stylesheet and fonts. Only `apps/docs/dist/client` is published. The deployment check runs the Cloudflare CLI in dry-run mode.

## Test the apps from the configurator

`src/lib/config.ts` has the files, commands and steps of the configurator, and `src/lib/pages.ts` has the pages. `pnpm --filter docs test` checks the text of each setup. These tests follow the steps with the real packages and databases, and sign in with Chrome. Run them when you change either file, or what `auth-ts generate` writes:

```sh
pnpm --filter @auth-ts/auth build
pnpm --filter docs build
pnpm --filter docs test:apps
```

The same tests build the [Next.js example](../../examples/nextjs-app-router), whose files are the code in `content/docs/nextjs.mdx`. Run them when you change one of those too, and update the tested versions in the guide together with the example's `package.json`.

[Their README](tests/apps/README.md) says what they need, and how to look at the apps.

## Cloudflare Workers

A push to `main` deploys the site. Use the workspace root for Workers Builds and set `NODE_VERSION` to `26`. Set the build command to `pnpm --filter docs build` and the deploy command to `pnpm --filter docs exec cf deploy dist/client`. The typed configuration in `apps/docs/cloudflare.config.ts` selects Worker `auth-ts` and custom domain `authts.dev`. No runtime bindings are required.

For an intentional manual release from the workspace root, `pnpm --filter docs deploy` builds and publishes the same static output.
