# auth.ts

Sign-up, sign-in and account management for TypeScript apps, running on your own server and database. `@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

- Sign in with a password, an emailed code or a passkey
- Email verification and password reset
- Identity checks before changing an email address, managing passkeys or deleting an account
- Works with [Drizzle](https://orm.drizzle.team) on SQLite and Postgres

## Install

```bash
pnpm add @auth-ts/auth
```

## Get started with TanStack Start

This guide adds sign-up and sign-in with email codes to a [TanStack Start](https://tanstack.com/start) app. It uses the [Drizzle](https://orm.drizzle.team) database you already have.

### 1. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth"
import { db } from "./database"

export const auth = createAuth({
  database: { db },
  emailCode: true
})
```

`db` is your Drizzle database, on SQLite or Postgres. Drizzle 0.45 and 1.0 both work.

Every sign-in method is off until you turn it on:

| Option      | What it adds                                                                             |
| ----------- | ---------------------------------------------------------------------------------------- |
| `password`  | Sign in with a password, change it and reset it.                                         |
| `emailCode` | Sign in with a code sent by email.                                                       |
| `passkey`   | Sign in with a passkey. Needs one of the others too, so a lost passkey locks nobody out. |

The server refuses the actions of a method that is off.

`src/routes/auth/action.ts`

```ts
import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../lib/auth"

export const Route = createFileRoute("/auth/action")({
  server: {
    handlers: {
      ANY: auth.handleRequest
    }
  }
})
```

### 2. Create the tables

This finds your `auth.ts` and writes the tables it needs to `auth-schema.ts`, next to it:

```bash
npx @auth-ts/auth generate
```

Add that file to `schema` in your Drizzle config. Then create and apply a migration as usual:

```bash
npx drizzle-kit generate
```

```bash
npx drizzle-kit migrate
```

On Cloudflare D1, use this in place of the last one:

```bash
npx cf d1 migrations apply <DATABASE_ID> --local --dir migrations --pattern 'migrations/*/migration.sql'
```

Leave out `--local` for the deployed database. On Drizzle 0.45, leave out `--dir` and `--pattern`.

Run all three again when you turn a sign-in method on or off. The first one replaces `auth-schema.ts`, so keep your own tables in another file. If your config isn't in a file named `auth.ts`, pass it with `--config`.

### 3. Call it from the browser

`src/lib/auth-client.ts`

```ts
import { createAuthClient } from "@auth-ts/auth/client"

export const authClient = createAuthClient()
```

`authClient.sendAction()` calls the server. Action names, values and error codes are all typed. The client also looks after the session cookie: it saves it at sign-in, renews it on each visit and deletes it at sign-out.

### 4. Add sign-up

`src/routes/sign-up.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { authClient } from "../lib/auth-client"

export const Route = createFileRoute("/sign-up")({ component: SignUpPage })

function SignUpPage() {
  const [signupSessionToken, setSignupSessionToken] = useState("")

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = String(new FormData(event.currentTarget).get("email"))
    const result = await authClient.sendAction("start_signup", {
      emailAddress
    })
    if (!result.ok) {
      alert(result.errorCode)
      return
    }
    setSignupSessionToken(result.values.signupSessionToken)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))
    const verifyResult = await authClient.sendAction(
      "verify_signup_email_address_verification_code",
      { signupSessionToken, verificationCode: code.replace("-", "") }
    )
    if (!verifyResult.ok) {
      alert(verifyResult.errorCode)
      return
    }
    const result = await authClient.sendAction("complete_signup_without_passkey_registration", {
      signupSessionToken
    })
    if (!result.ok) {
      alert(result.errorCode)
      return
    }
    window.location.href = "/account"
  }

  if (signupSessionToken === "") {
    return (
      <form key="email" onSubmit={sendCode}>
        <h1>Create an account</h1>
        <input name="email" type="email" placeholder="Email address" required />
        <button>Continue</button>
      </form>
    )
  }
  return (
    <form key="code" onSubmit={verifyCode}>
      <h1>Verify your email address</h1>
      <input name="code" placeholder="Code" autoComplete="one-time-code" required />
      <button>Create account</button>
    </form>
  )
}
```

### 5. Add sign-in

`src/routes/sign-in.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { authClient } from "../lib/auth-client"

export const Route = createFileRoute("/sign-in")({ component: SignInPage })

function SignInPage() {
  const [emailCodeSigninSessionToken, setEmailCodeSigninSessionToken] = useState("")

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = String(new FormData(event.currentTarget).get("email"))
    const result = await authClient.sendAction("start_email_code_signin", { emailAddress })
    if (!result.ok) {
      alert(result.errorCode)
      return
    }
    setEmailCodeSigninSessionToken(result.values.emailCodeSigninSessionToken)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))
    const result = await authClient.sendAction("verify_email_code_signin_email_code", {
      emailCodeSigninSessionToken,
      emailCode: code.replace("-", "").toUpperCase()
    })
    if (!result.ok) {
      alert(result.errorCode)
      return
    }
    window.location.href = "/account"
  }

  if (emailCodeSigninSessionToken === "") {
    return (
      <form key="email" onSubmit={sendCode}>
        <h1>Sign in</h1>
        <input name="email" type="email" placeholder="Email address" required />
        <button>Continue</button>
      </form>
    )
  }
  return (
    <form key="code" onSubmit={verifyCode}>
      <h1>Enter your code</h1>
      <input name="code" placeholder="Code" autoComplete="one-time-code" required />
      <button>Sign in</button>
    </form>
  )
}
```

### 6. Show the signed-in user

`src/routes/account.tsx`

```tsx
import { InvalidAuthSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"

const loadAccount = createServerFn().handler(async () => {
  try {
    const [authSession, authSessionToken] = await auth.validateRequestAuthSessionToken(getRequest())
    const user = await auth.getUser(authSession.userId)
    return { authSessionToken, userEmailAddress: user.emailAddress }
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      throw redirect({ href: "/sign-in" })
    }
    throw error
  }
})

export const Route = createFileRoute("/account")({
  loader: () => loadAccount(),
  component: AccountPage
})

function AccountPage() {
  const { authSessionToken, userEmailAddress } = Route.useLoaderData()

  async function signOut() {
    await authClient.sendAction("sign_out", { authSessionToken })
    window.location.href = "/sign-in"
  }

  return (
    <>
      <h1>Signed in as {userEmailAddress}</h1>
      <button onClick={signOut}>Sign out</button>
    </>
  )
}
```

### 7. Block injected scripts

A script injected into your pages could act as the signed-in user or steal their session token, so only allow your own scripts to run. These headers do that, and stop browsers from storing pages that contain the token.

`src/start.ts`

```ts
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start"

const csrfMiddleware = createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === "serverFn"
})

const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const nonce = crypto.randomUUID()
  const result = await next({ context: { nonce } })
  result.response.headers.set("Cache-Control", "no-cache, no-store, must-revalidate")
  if (import.meta.env.PROD) {
    result.response.headers.set(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'self' 'nonce-${nonce}'; base-uri 'none'; img-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; form-action 'none'`
    )
  }
  return result
})

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeadersMiddleware, csrfMiddleware]
}))
```

TanStack Start protects your server functions from requests made by other websites (CSRF), but only while you don't have a `src/start.ts`. Now that you do, `csrfMiddleware` adds the same protection back.

`src/router.tsx`

```tsx
import { createRouter } from "@tanstack/react-router"
import { getGlobalStartContext } from "@tanstack/react-start"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  return createRouter({
    routeTree,
    ssr: { nonce: getGlobalStartContext()?.nonce }
  })
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
```

The policy only applies to production builds, and it blocks everything that isn't listed. If your app loads fonts, or images and styles from other sites, add them to it.

### 8. Delete expired data

Run `auth.cleanDatabase()` every night to delete expired sessions and unfinished sign-ups.

`src/server.ts`

```ts
import handler from "@tanstack/react-start/server-entry"
import { auth } from "./lib/auth"

export default {
  fetch: (request: Request) => handler.fetch(request),
  async scheduled() {
    await auth.cleanDatabase()
  }
}
```

On Cloudflare, set that file as the entrypoint and run it at midnight UTC:

`cloudflare.config.ts`

```ts
import { defineConfig, triggers } from "cf/config"

export default defineConfig({
  worker: {
    // your other settings
    entrypoint: "./src/server.ts",
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
```

On any other host, call `auth.cleanDatabase()` from its daily scheduler.

### 9. Try it

Start your app and open `/sign-up`. The code is printed in the terminal until you add an email provider.

The [example app](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1) also has passwords, passkeys, password reset and account settings. There's a [Neon version](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-neon) too.

## Send emails

Pass `sendEmail` to send real emails with any provider:

```ts
export const auth = createAuth({
  database: { db },
  emailCode: true,
  sendEmail: async (toEmailAddress, subject, body) => {
    // Call your email provider here.
  }
})
```

## Options

| Option                  | Default                 | What it does                                                                        |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `database`              | Required                | Your Drizzle database, as `{ db }`.                                                 |
| `basePath`              | `/auth`                 | Where the auth route lives. Set the same value in `createAuthClient`.               |
| `sendEmail`             | Prints to the terminal  | Sends an email.                                                                     |
| `trustedOrigins`        | `[]`                    | The URLs of apps on other domains that can use this auth server.                    |
| `rateLimit`             | `"database"`            | Where attempts are counted. See [Rate limits](#rate-limits).                        |
| `clientIPAddressHeader` | `X-Real-IP`             | The header with the visitor's IP address, such as `CF-Connecting-IP` on Cloudflare. |
| `logs`                  | Errors and cleanup runs | Which events are logged.                                                            |

`createAuthClient` takes `basePath` and `baseURL`. `baseURL` is the auth server's URL and defaults to the current site.

## Table and column names

Names are singular and in snake_case by default, such as `auth_session` and `email_address`. Two options change that:

```ts
export const auth = createAuth({
  database: { db, plural: true, camelCase: true },
  emailCode: true
})
```

| Options     | Table           | Column          |
| ----------- | --------------- | --------------- |
| Neither     | `auth_session`  | `email_address` |
| `plural`    | `auth_sessions` | `email_address` |
| `camelCase` | `authSession`   | `emailAddress`  |
| Both        | `authSessions`  | `emailAddress`  |

If you change these, [create the tables](#2-create-the-tables) again.

## Rate limits

auth.ts limits password attempts, code attempts and emails. It counts them in your database, so every running copy of your app shares the same count.

If your app runs as a single server, you can count them in memory instead. That saves a table and a database call per attempt, but the counts are lost on restart:

```ts
rateLimit: "memory"
```

If you switch between the two later, [create the tables](#2-create-the-tables) again.

To use your own rate limiter, pass a function. Return `true` to allow the attempt or `false` to block it. It can be async:

```ts
rateLimit: async (key) => {
  const { success } = await myRateLimiter.limit(key)
  return success
}
```

The key is the name of the limit and who it is for, such as `userPasswordAuthenticationRateLimit:<user id>`.

To turn off every limit, such as in automated tests, set `rateLimit: false`. Don't do this on a live site: the limits stop people from guessing passwords and codes.

## Without Drizzle

`createAuthDatabase` takes three functions that run SQL. This one uses Cloudflare D1:

```ts
import { createAuthDatabase } from "@auth-ts/auth"
import { env } from "cloudflare:workers"

export const authDatabase = createAuthDatabase({
  query: (statement, params) =>
    env.DB.prepare(statement)
      .bind(...params)
      .raw(),
  execute: (statement, params) =>
    env.DB.prepare(statement)
      .bind(...params)
      .run(),
  async transaction(statements) {
    const results = await env.DB.batch(
      statements.map(({ statement, params }) => env.DB.prepare(statement).bind(...params))
    )
    return results.map(({ results }) => results.map((row) => Object.values(row as object)))
  }
})
```

Pass it to `createAuth` as `database: authDatabase`. It also takes `plural`, `camelCase` and `dialect`, which is `"sqlite"` unless you set it to `"postgresql"`. On Postgres, run `transaction` with repeatable read isolation, so a one-time code can't be used twice at the same moment.

To get the tables as SQL:

```bash
npx @auth-ts/auth generate --sql --output migrations/0001_auth.sql
```

It writes every table each time, so add new ones to a later migration yourself.

## Auth server on a different domain

One auth server can serve any number of apps on other domains. On the auth server, list their URLs in `trustedOrigins`. Every other website is refused:

```ts
export const auth = createAuth({
  database: { db },
  emailCode: true,
  trustedOrigins: ["https://app.example.com", "https://admin.example.com"]
})
```

Capacitor, Tauri and Electron apps go in the same list, such as `capacitor://localhost` or `tauri://localhost`. Tauri's native fetch sends the app's address too, so always list Tauri apps: `tauri://localhost` on Mac and `http://tauri.localhost` on Windows. Requests that don't send an address, such as those from games, work without being listed.

In each app, set `baseURL` to the auth server's URL:

```ts
export const authClient = createAuthClient({ baseURL: "https://auth.example.com" })
```

Add the same URL to the policy in `src/start.ts`: `connect-src 'self' https://auth.example.com`.

The session cookie is saved on each app's own domain, so people sign in to each app separately. A passkey only works on the domain it was created on. To read the signed-in user in an app, call `createAuth` there with the same database.

## License

`@auth-ts/auth` and the examples are based on Pilcrow's MIT-licensed code. See [`packages/auth/LICENSE`](https://github.com/auth-ts/auth-ts/blob/main/packages/auth/LICENSE) and the `LICENSE` file in each example. Everything else is under the [Apache License 2.0](https://github.com/auth-ts/auth-ts/blob/main/LICENSE).
