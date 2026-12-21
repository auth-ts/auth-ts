# auth.ts

Pilcrow's authentication architecture, packaged for TypeScript, with your own database and your own UI.

Sign-up, sign-in and account management for TypeScript apps, running on your own server and database. `@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

- Sign in with a password, an emailed code or a passkey
- Email verification and password reset
- Identity checks before changing an email address, managing passkeys or deleting an account
- Works with [Drizzle](https://orm.drizzle.team) on SQLite and Postgres

## Install

```bash
pnpm add @auth-ts/auth
```

On Node.js, you need version 22 or newer.

## Get started with TanStack Start

This guide adds sign-up and sign-in with email codes to a [TanStack Start](https://tanstack.com/start) app. It uses the [Drizzle](https://orm.drizzle.team) database you already have.

### 1. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"

export const auth = createAuth({
  database: { db },
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: async (emailAddress, verificationCode) => {
      console.log(`Your email address verification code is: ${verificationCode}`)
    },
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: async (
      emailAddress,
      verificationCode
    ) => {
      console.log(`Your email address verification code is: ${verificationCode}`)
    },
    sendIdentityVerificationEmailCode: async (emailAddress, emailCode) => {
      console.log(`Your sign-in code is: ${emailCode}`)
    }
  },
  signinCode: {
    sendSigninEmailCode: async (emailAddress, emailCode) => {
      console.log(`Your sign-in code is: ${emailCode}`)
    }
  },
  setCookie
})
```

This prints the codes in the terminal. [Send emails](#send-emails) shows how to send them.

`db` is your Drizzle database, on SQLite or Postgres. Drizzle 0.45 and 1.0 both work. `setCookie` lets auth.ts renew the session cookie, so people who keep using your app stay signed in. Drizzle's SQLite proxy needs its `batch` function, and its Postgres proxy doesn't work.

Every sign-in method is off until you add it:

| Option       | What it adds                                                                             |
| ------------ | ---------------------------------------------------------------------------------------- |
| `password`   | Sign in with a password, change it and reset it.                                         |
| `signinCode` | Sign in with a code sent by email.                                                       |
| `passkey`    | Sign in with a passkey. Needs one of the others too, so a lost passkey locks nobody out. |

The server refuses the actions of a method that is off.

To turn a method off for a while, set `enabled: false`. Its tables stay, so no accounts lose their password or passkeys:

```ts
signinCode: {
  enabled: false,
  sendSigninEmailCode: async (emailAddress, emailCode) => {
    // unchanged
  }
}
```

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

`authClient.sendAction()` calls the server. Action names, values and error codes are all typed. The server sets and clears the session cookies. They are `HttpOnly`, so scripts on your pages can't read them.

### 4. Add sign-up

`src/routes/sign-up.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { authClient } from "../lib/auth-client"

export const Route = createFileRoute("/sign-up")({ component: SignUpPage })

function SignUpPage() {
  const [codeSent, setCodeSent] = useState(false)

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

    setCodeSent(true)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))

    const verifyResult = await authClient.sendAction(
      "verify_signup_email_address_verification_code",
      { verificationCode: code.replace("-", "") }
    )

    if (!verifyResult.ok) {
      alert(verifyResult.errorCode)
      return
    }

    const result = await authClient.sendAction("complete_signup_without_passkey_registration")

    if (!result.ok) {
      alert(result.errorCode)
      return
    }

    window.location.href = "/account"
  }

  if (!codeSent) {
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
  const [codeSent, setCodeSent] = useState(false)

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = String(new FormData(event.currentTarget).get("email"))
    const result = await authClient.sendAction("start_email_code_signin", { emailAddress })

    if (!result.ok) {
      alert(result.errorCode)
      return
    }

    setCodeSent(true)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))

    const result = await authClient.sendAction("verify_email_code_signin_email_code", {
      emailCode: code.replace("-", "").toUpperCase()
    })

    if (!result.ok) {
      alert(result.errorCode)
      return
    }

    window.location.href = "/account"
  }

  if (!codeSent) {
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
    const { authSession } = await auth.validateRequestAuthSessionToken(getRequest())
    const user = await auth.getUser(authSession.userId)
    return { userEmailAddress: user.emailAddress }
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
  const { userEmailAddress } = Route.useLoaderData()

  async function signOut() {
    await authClient.sendAction("sign_out")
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

### 7. Delete expired data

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

### 8. Try it

Start your app and open `/sign-up`. The code is printed in the terminal.

The [example app](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1) also has passwords, passkeys, password reset and account settings. There's a [Neon version](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-neon) too.

## Send emails

auth.ts tells you when to send an email, and you write it. These examples call a `sendEmail` function that you write with your email provider:

`src/lib/email.ts`

```ts
export async function sendEmail(
  toEmailAddress: string,
  subject: string,
  body: string
): Promise<void> {
  // Call your email provider here.
}
```

Import it in `src/lib/auth.ts`, then add the emails below to `createAuth`. The ones with a code are required. The others are optional, and aren't sent if you leave them out.

### Every app

```ts
emailAddress: {
  sendSignupEmailAddressVerificationCodeEmail: async (emailAddress, emailAddressVerificationCode) => {
    await sendEmail(
      emailAddress,
      "Verify your account email address",
      `Your email address verification code is: ${emailAddressVerificationCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
    )
  },
  sendSignedInNotificationEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "New sign-in to your account",
      `We detected a recent login to your account. If this wasn't you, please secure your account by resetting your password immediately.`
    )
  },
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: async (emailAddress, emailAddressVerificationCode) => {
    await sendEmail(
      emailAddress,
      "Verify your new account email address",
      `Your email address verification code is: ${emailAddressVerificationCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
    )
  },
  sendEmailAddressUpdatedNotificationEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "Your account email address was recently updated",
      `This email address is no longer tied to your account.`
    )
  }
}
```

### Email codes

```ts
signinCode: {
  sendSigninEmailCode: async (emailAddress, emailCode) => {
    await sendEmail(
      emailAddress,
      "Sign in to your account",
      `Your sign-in code is: ${emailCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
    )
  }
}
```

Also add this to `emailAddress`:

```ts
sendIdentityVerificationEmailCode: async (emailAddress, emailCode) => {
  await sendEmail(
    emailAddress,
    "Sign in to your account",
    `Your sign-in code is: ${emailCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
  )
}
```

`sendIdentityVerificationEmailCode` confirms it's them before a sensitive change, such as deleting their account.

### Passwords

```ts
password: {
  sendPasswordResetEmailCodeEmail: async (emailAddress, emailCode) => {
    await sendEmail(
      emailAddress,
      "Reset your account password",
      `Your password reset code is: ${emailCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
    )
  },
  sendPasswordUpdatedEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "Your account password was recently updated",
      `Your account password was recently updated. If you did not make this change, please secure your account by resetting your password immediately.`
    )
  }
}
```

After someone changes or resets their password, ask if they want to sign out everywhere, in case someone else knows the old one:

```ts
if (confirm("Do you want to sign out of all devices?")) {
  await authClient.sendAction("sign_out_all_devices")
}
```

### Passkeys

Passkeys also need `sendIdentityVerificationEmailCode` in `emailAddress`, from [Email codes](#email-codes).

```ts
passkey: {
  sendPasskeyRegisteredNotificationEmail: async (emailAddress, passkeyName) => {
    await sendEmail(
      emailAddress,
      "A new passkey was registered to your account",
      `A new passkey "${passkeyName}" was registered to your account. If you did not make this change, please secure your account by signing in to your account immediately.`
    )
  },
  sendPasskeyDeletedNotificationEmail: async (emailAddress, passkeyName) => {
    await sendEmail(
      emailAddress,
      "A passkey was deleted from your account",
      `Your passkey "${passkeyName}" was deleted from your account. If you did not make this change, please secure your account by signing in to your account immediately.`
    )
  }
}
```

Your page creates the passkey in the browser. The server expects these settings:

```ts
const credential = await navigator.credentials.create({
  publicKey: {
    challenge: new Uint8Array(0),
    rp: { name: "My app", id: window.location.hostname },
    user: { id: new TextEncoder().encode(userId), name: emailAddress, displayName: emailAddress },
    pubKeyCredParams: [
      { type: "public-key", alg: -8 },
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 }
    ],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    extensions: {
      credentialProtectionPolicy: "userVerificationRequired",
      enforceCredentialProtectionPolicy: false
    }
  }
})
```

Set `userVerification: "required"` in `navigator.credentials.get()` too.

## Options

| Option                  | Default                 | What it does                                                                        |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `database`              | Required                | Your Drizzle database, as `{ db }`.                                                 |
| `basePath`              | `/auth`                 | Where the auth route lives. Set the same value in `createAuthClient`.               |
| `trustedOrigins`        | `[]`                    | The addresses of other apps that can call this auth server.                         |
| `setCookie`             | None                    | Your framework's function for setting a cookie. Renews the session cookie.          |
| `cookieDomain`          | The current domain      | Shares the cookies between subdomains, such as `example.com`.                       |
| `rateLimit`             | `"database"`            | Where attempts are counted. See [Rate limits](#rate-limits).                        |
| `clientIPAddressHeader` | `X-Real-IP`             | The header with the visitor's IP address, such as `CF-Connecting-IP` on Cloudflare. |
| `logs`                  | Errors and cleanup runs | Which events are logged.                                                            |

`createAuthClient` takes `basePath`, `baseURL` and `fetch`. `baseURL` is the auth server's URL and defaults to the current site. Pass your own `fetch` to add headers, a timeout or logging.

## Table and column names

Names are singular and in snake_case by default, such as `auth_session` and `email_address`. Two options change that:

```ts
export const auth = createAuth({
  database: { db, plural: true, camelCase: true }
  // your other settings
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

The key is the name of the limit and who it is for, such as `userPasswordAuthenticationRateLimit:<user id>`. Allow 5 attempts, then 1 more each minute. For keys that start with `unverifiedEmailAddressEmailRateLimit`, allow 1 more every 30 minutes.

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

## Several apps, one set of accounts

Give every app the same database and its own `/auth` route, as in [step 1](#1-create-the-auth-server). Accounts are shared, and it works on any domain. People sign in to each app separately, and a passkey only works on the domain it was created on.

### Subdomains

To sign in once for every subdomain, set `cookieDomain` to the domain they share:

```ts
export const auth = createAuth({
  cookieDomain: "example.com"
  // your other settings
})
```

Apps on subdomains can also call one auth server instead of having their own route. List their URLs in `trustedOrigins` on that server, and set `baseURL` in each app:

```ts
trustedOrigins: ["https://app.example.com", "https://admin.example.com"]
```

```ts
export const authClient = createAuthClient({ baseURL: "https://auth.example.com" })
```

Safari can sign people out after 7 days when the auth server is hosted somewhere else than the app, so prefer a route in each app. An app on a completely different domain always needs its own route, because browsers block cookies from other sites.

## Behind a proxy

If your proxy handles HTTPS, it has to tell your app the real address, or passkeys won't work. Most hosts already do this. In nginx:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Real-IP $remote_addr;
```

## Native apps and games

Send requests with the platform's native HTTP client, such as `URLSession` in Swift or `CapacitorHttp` in Capacitor. It keeps the session cookie and sends it with each request. In Electron, use `net.fetch` in the main process. A web view's own `fetch` won't keep the cookie.

Add the header `Sec-Fetch-Site: same-origin` to each request. Browsers send it themselves, and the server answers 403 without it. In Swift:

```swift
var request = URLRequest(url: URL(string: "https://example.com/auth/action")!)
request.httpMethod = "POST"
request.setValue("same-origin", forHTTPHeaderField: "Sec-Fetch-Site")
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
```

Tauri doesn't need the header. Pass its native fetch to the client:

```ts
import { createAuthClient } from "@auth-ts/auth/client"
import { fetch } from "@tauri-apps/plugin-http"

export const authClient = createAuthClient({ baseURL: "https://auth.example.com", fetch })
```

It includes the app's address in each request, so list that in `trustedOrigins`: `tauri://localhost` on Mac and `http://tauri.localhost` on Windows.

## License

`@auth-ts/auth` and the examples are based on Pilcrow's MIT-licensed code. See [`packages/auth/LICENSE`](https://github.com/auth-ts/auth-ts/blob/main/packages/auth/LICENSE) and the `LICENSE` file in each example. Everything else is under the [Apache License 2.0](https://github.com/auth-ts/auth-ts/blob/main/LICENSE).
