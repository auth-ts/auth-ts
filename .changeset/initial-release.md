---
"@auth-ts/auth": minor
---

First release of `@auth-ts/auth`: sign-up, sign-in and account management for TypeScript apps, with your own server, database and UI. It's a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples, with [additions of our own](https://github.com/auth-ts/auth-ts/blob/main/PILCROW_DIFFERENCES.md).

Start with the [installation guide](https://authts.dev/docs/installation), or copy the files for your setup from the [configurator](https://authts.dev/docs/configurator).

**What's in it**

- **Ways to sign in:** a [password](https://authts.dev/docs/sign-in/password), a code by [email](https://authts.dev/docs/sign-in/email) or [text](https://authts.dev/docs/sign-in/phone), a [passkey](https://authts.dev/docs/sign-in/passkey), or [Google, GitHub or another OAuth provider](https://authts.dev/docs/sign-in/oauth). Each one is off until you add it, and passkeys need one of the others too. New passkeys [prefer post-quantum algorithms](https://authts.dev/docs/production/algorithms), on devices that have them.
- **Accounts** with an email address, a phone number or both, and optional [usernames](https://authts.dev/docs/account/username). People can reset their password, change or remove how they sign in, and delete their account, with [an identity check](https://authts.dev/docs/account/verify) before sensitive changes.
- **[Two-step verification](https://authts.dev/docs/account/two-factor)** for passwords, with an authenticator app, email or text, and recovery codes. It doesn't add a step to the other ways to sign in. For one strong way in, let people [allow only passkeys](https://authts.dev/docs/account/passkey-only).
- **[Sessions](https://authts.dev/docs/sessions)** in your database, with a [device list](https://authts.dev/docs/sessions/devices), ["remember me"](https://authts.dev/docs/sign-in/remember-me), [account switching](https://authts.dev/docs/sessions/account-switching) and [JWTs](https://authts.dev/docs/sessions/jwt) for other services. Your server can [sign out one user or everyone](https://authts.dev/docs/sessions/everywhere#from-your-server). JWTs that already exist keep working until they expire, after 5 minutes by default.
- **Your own rules and code:** decide who can [sign up](https://authts.dev/docs/sign-up/restrict) or [sign in](https://authts.dev/docs/sign-in/restrict), run [callbacks](https://authts.dev/docs/callbacks), and ask people to [confirm your app's own actions](https://authts.dev/docs/account/application-actions).
- **Safe with several tabs:** each step says which sign-up, sign-in or change its page shows, so [an old tab can't act on a newer one](https://authts.dev/docs/sessions#several-tabs).
- **Typed actions:** with `createAuthClient<typeof auth>()`, your editor suggests the actions, values and error codes for what you've configured.

**What you need**

- TypeScript 5.4 or newer. On Node.js, version 24.6 or newer.
- A framework that can pass a Web `Request` to a function and return its `Response`. The guides use TanStack Start, and there's one for [Next.js](https://authts.dev/docs/nextjs).
- A [database](https://authts.dev/docs/database): SQLite, Postgres or Cloudflare D1 with Drizzle 0.45 or 1.0, SQLite or Postgres with your own SQL functions, MongoDB 7 or newer as a replica set, or any other with your own adapter. The MongoDB adapter needs version 7.9 or newer of the `mongodb` 7 driver, or version 8.

Every table has random IDs, unless you [choose integers, UUIDs or your own](https://authts.dev/docs/database#ids). [Dates have milliseconds](https://authts.dev/docs/database#how-dates-are-saved), and are a `Date` in your own queries too.

With Drizzle, `auth-ts generate` writes the schema for the options you use. Run it again and apply the migration when you turn a sign-in method on or off. It only compares your config with the file it replaces: `auth-schema.ts`, or the one you choose with `--output`. If your config would remove or change [something it protects](https://authts.dev/docs/database#what-generate-protects) in that file, such as passwords or passkeys, it stops unless you use `--allow-removal`. It doesn't check everything, and can't notice this if the file is missing or old, so [keep it in Git](https://authts.dev/docs/database#keep-auth-schemats-in-git) and read every migration before you apply it. You can also [check it in CI](https://authts.dev/docs/database#check-it-in-ci).

Removing a method for good deletes what people saved with it, so [read this first](https://authts.dev/docs/database#add-a-method-later).

**Before you deploy**

Go through the [production checklist](https://authts.dev/docs/production/checklist). At least:

- [Send real codes](https://authts.dev/docs/production/delivery) instead of printing them.
- Check the [headers of your proxy](https://authts.dev/docs/production/proxy), so secure cookies, passkeys and limits for IP addresses work.
- Plan for [the dates when older algorithms are retired](https://authts.dev/docs/production/algorithms#dates-to-plan-for).
- Run [`auth.cleanDatabase()`](https://authts.dev/docs/production/cleanup) every night.
- Keep [rate limits](https://authts.dev/docs/production/rate-limits) on. They stop people from guessing passwords and codes.
- Keep your encryption keys with your other secrets, and [plan how to change them](https://github.com/auth-ts/auth-ts/blob/main/SECURITY.md#secret-and-key-rotation).
