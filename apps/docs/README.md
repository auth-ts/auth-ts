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

TanStack Start prerenders each route and both JSON indexes. The build checks local links and search coverage and writes a sitemap and robots file. Only `apps/docs/dist/client` is published. The deployment check runs the Cloudflare CLI in dry-run mode.

## Cloudflare Workers

Wait until `@auth-ts/auth` is published on npm before deploying the site. The homepage and installation guide use the published package.

Use the workspace root for Workers Builds. Set the build command to `pnpm --filter docs build` and the deploy command to `pnpm --filter docs exec cf deploy dist/client`. The typed configuration in `apps/docs/cloudflare.config.ts` selects Worker `auth-ts` and custom domain `authts.dev`. No runtime bindings are required.

For an intentional manual release from the workspace root, `pnpm --filter docs deploy` builds and publishes the same static output.
