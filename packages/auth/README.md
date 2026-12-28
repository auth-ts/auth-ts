# <img src="https://authts.dev/favicon.svg" width="36" height="36" align="middle" alt="" /> auth.ts

Sign-up, sign-in and account management for TypeScript apps, with your own server, database and UI.

[Documentation](https://authts.dev/docs) · [Live demo](https://demo.authts.dev) · [Configurator](https://authts.dev/docs/configurator)

`@auth-ts/auth` runs in your app. Your forms send named actions to one route on your server, and it writes to your database and manages the cookies. It's a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

## Features

- **Ways to sign in:** a password, a code by email or text, a [passkey](https://authts.dev/docs/sign-in/passkey), or [Google, GitHub or another OAuth provider](https://authts.dev/docs/sign-in/oauth)
- **Accounts** with an email address, a phone number or both, and optional [usernames](https://authts.dev/docs/account/username)
- **[Two-step verification](https://authts.dev/docs/account/two-factor)** with an authenticator app, email or text, and recovery codes
- **Account changes,** such as a password reset or a new email address, with [an identity check](https://authts.dev/docs/account/verify) before sensitive ones
- **[Sessions](https://authts.dev/docs/sessions)** in your database, with a [device list](https://authts.dev/docs/sessions/devices), [account switching](https://authts.dev/docs/sessions/account-switching) and [JWTs](https://authts.dev/docs/sessions/jwt) for other services
- **Typed actions:** your editor suggests the actions, values and error codes for the methods you turn on

## Works with

| Your database                       | How to connect it                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| SQLite, Postgres or Cloudflare D1   | [Drizzle](https://authts.dev/docs/database#generate-your-schema), 0.45 or 1.0  |
| MongoDB 7 or newer                  | [The MongoDB adapter](https://authts.dev/docs/database#mongodb)                |
| SQLite or Postgres, without Drizzle | [Two functions that run SQL](https://authts.dev/docs/database#without-drizzle) |
| Any other                           | [Your own adapter](https://authts.dev/docs/database#without-sql)               |

The guides use [TanStack Start](https://tanstack.com/start). [Other frameworks](https://authts.dev/docs/installation#can-i-use-another-framework) work if they can pass a Web `Request` to a function and return its `Response`. You need TypeScript 5.4 or newer. On Node.js, you need version 22 or newer.

## Install

```bash
pnpm add @auth-ts/auth
```

## Quick start

This adds sign-up and sign-in with email codes to a TanStack Start app, with Drizzle and SQLite. On Node.js, this setup needs version 22.13 or newer, because it uses the built-in `node:sqlite`. For another database or other sign-in methods, copy the files from the [configurator](https://authts.dev/docs/configurator).

### 1. Connect your database

If your app already uses Drizzle, export its connection as `db` from `src/lib/database.ts` and skip the rest of this step. Otherwise, install Drizzle:

```bash
pnpm add drizzle-orm@1.0.0-rc.6
```

```bash
pnpm add -D drizzle-kit@1.0.0-rc.6
```

`src/lib/database.ts`

```ts
import { drizzle } from "drizzle-orm/node-sqlite"

export const db = drizzle("auth.sqlite")
```

`drizzle.config.ts`

```ts
import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/lib/auth-schema.ts",
  out: "./migrations",
  dbCredentials: { url: "auth.sqlite" }
})
```

Add `auth.sqlite` to `.gitignore`, because it holds your users' data.

### 2. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"

export const auth = createAuth({
  database: { db },
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: async (emailAddress, verificationCode) => {
      console.log(emailAddress, `Your email address verification code is: ${verificationCode}`)
    },
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: async (
      emailAddress,
      verificationCode
    ) => {
      console.log(emailAddress, `Your email address verification code is: ${verificationCode}`)
    },
    sendIdentityVerificationEmailCode: async (emailAddress, emailCode) => {
      console.log(emailAddress, `Your sign-in code is: ${emailCode}`)
    }
  },
  signinCode: {
    sendSigninEmailCode: async (emailAddress, emailCode) => {
      console.log(emailAddress, `Your sign-in code is: ${emailCode}`)
    }
  },
  setCookie
})
```

This prints the codes in the terminal. [Send emails](https://authts.dev/docs/production/delivery) shows how to send them. Every sign-in method is off until you [add it](https://authts.dev/docs/options).

`src/routes/api/auth/$.ts`

```ts
import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../../lib/auth"

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      ANY: auth.handleRequest
    }
  }
})
```

### 3. Create the tables

This finds your `auth.ts` and writes the tables it needs to `auth-schema.ts`, next to it:

```bash
pnpm exec auth-ts generate
```

If you have your own Drizzle config, add that file to its `schema`. Then create and apply a migration:

```bash
pnpm exec drizzle-kit generate
```

```bash
pnpm exec drizzle-kit migrate
```

On Cloudflare D1, [apply it with `cf`](https://authts.dev/docs/database#generate-your-schema) instead. Run these again when you turn a sign-in method on or off, or update `@auth-ts/auth`. Read [what removing one deletes](https://authts.dev/docs/database#add-a-method-later) first.

### 4. Call it from the browser

`src/lib/auth-client.ts`

```ts
import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

export const authClient = createAuthClient<typeof auth>()
```

Your sign-up form sends the email address:

```ts
try {
  const result = await authClient.sendAction("start_signup", { emailAddress })

  if (!result.ok) {
    console.log(result.errorCode)
  }
} catch (error) {
  console.error("The request failed", error)
}
```

If the request fails, the code may still have been sent. Check the terminal, or your inbox if you've connected email delivery, before requesting another code.

Two more actions create the account and sign the person in: `verify_signup_email_address_verification_code`, then `complete_signup_without_passkey_registration`. Both take the `signupSessionId` from `result.values`. If another tab has started a newer sign-up since, they [return `conflict`](https://authts.dev/docs/sessions#several-tabs) and leave that one alone.

### 5. Add the pages

[Your first sign-in](https://authts.dev/docs/first-sign-in) has the complete sign-up, sign-in and account pages for this setup. Copy them into your app, then open `/sign-up`.

## Guides

| To do this                                   | Read                                                                                                                                                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a way to sign in                         | [Password](https://authts.dev/docs/sign-in/password), [email code](https://authts.dev/docs/sign-in/email), [text message](https://authts.dev/docs/sign-in/phone), [passkey](https://authts.dev/docs/sign-in/passkey), [OAuth](https://authts.dev/docs/sign-in/oauth) |
| Load the signed-in user                      | [Current user](https://authts.dev/docs/sessions/current)                                                                                                                                                                                                             |
| Let people change their account              | [Identity checks and every change](https://authts.dev/docs/account/verify), [password reset](https://authts.dev/docs/account/reset), [account deletion](https://authts.dev/docs/account/delete)                                                                      |
| Decide who gets in                           | [Restrict sign-up](https://authts.dev/docs/sign-up/restrict), [restrict sign-in](https://authts.dev/docs/sign-in/restrict)                                                                                                                                           |
| Run your own code                            | [Callbacks](https://authts.dev/docs/callbacks), [confirm your own actions](https://authts.dev/docs/account/application-actions)                                                                                                                                      |
| Share accounts, or sign in from a native app | [Several apps](https://authts.dev/docs/production/several-apps), [native apps and games](https://authts.dev/docs/production/native)                                                                                                                                  |
| Look something up                            | [Options](https://authts.dev/docs/options), [client actions](https://authts.dev/docs/reference/actions), [server functions](https://authts.dev/docs/reference/server), [error codes](https://authts.dev/docs/reference/errors)                                       |

## Before you deploy

Go through the [production checklist](https://authts.dev/docs/production/checklist). At least:

- [Send real codes](https://authts.dev/docs/production/delivery) instead of printing them.
- [Delete expired data](https://authts.dev/docs/production/cleanup) every night.
- [Check your proxy's headers](https://authts.dev/docs/production/proxy), so passkeys and limits for IP addresses work.

## Examples

Each one is a complete TanStack Start app with every sign-in method and account settings:

- [Cloudflare D1](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1), which is also the [live demo](https://demo.authts.dev)
- [Neon Postgres](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-neon)
- [MongoDB](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-mongodb)

## Security and contributing

- **Found a vulnerability?** [Report it privately](https://github.com/auth-ts/auth-ts/blob/main/SECURITY.md).
- **How it's built:** the [security architecture](https://authts.dev/docs/production/security) and the [differences from Pilcrow's examples](https://github.com/auth-ts/auth-ts/blob/main/PILCROW_DIFFERENCES.md)
- **Want to help?** Read the [contributing guide](https://github.com/auth-ts/auth-ts/blob/main/CONTRIBUTING.md).

## License

`@auth-ts/auth` and the examples are based on Pilcrow's MIT-licensed code. See [`packages/auth/LICENSE`](https://github.com/auth-ts/auth-ts/blob/main/packages/auth/LICENSE) and the `LICENSE` file in each example. Everything else is under the [Apache License 2.0](https://github.com/auth-ts/auth-ts/blob/main/LICENSE).
