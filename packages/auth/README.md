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

## Get started with TanStack Start

This guide adds sign-up and sign-in with email codes to a [TanStack Start](https://tanstack.com/start) app. It uses a Cloudflare D1 database.

### 1. Connect the database

`src/lib/auth-database.ts`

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

`DB` is your D1 binding. auth.ts creates its tables the first time it runs, and deletes expired data once a day.

### 2. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth"
import { authDatabase } from "./auth-database"

export const auth = createAuth({
  database: authDatabase
})
```

`src/routes/auth/action.ts`

```ts
import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../lib/auth"

export const Route = createFileRoute("/auth/action")({
  server: {
    handlers: {
      POST: ({ request }) => auth.handleRequest(request)
    }
  }
})
```

### 3. Call it from the browser

`src/lib/auth-client.ts`

```ts
import { createAuthClient } from "@auth-ts/auth/client"

export const authClient = createAuthClient()
```

`authClient.sendAction()` calls the server. It also saves the session cookie when someone signs in, and deletes it when they sign out.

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
    const emailAddress = new FormData(event.currentTarget).get("email")
    const result = await authClient.sendAction<{ signupSessionToken: string }>("start_signup", {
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
    const emailAddress = new FormData(event.currentTarget).get("email")
    const result = await authClient.sendAction<{ emailCodeSigninSessionToken: string }>(
      "start_email_code_signin",
      { emailAddress }
    )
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
import { getRequest, setCookie } from "@tanstack/react-start/server"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"

const loadAccount = createServerFn().handler(async () => {
  const request = getRequest()
  try {
    const [authSession, authSessionToken] = await auth.validateRequestAuthSessionToken(request)
    const user = await auth.getUser(authSession.userId)

    // Keeps people who use your app signed in.
    setCookie("auth_session_token", authSessionToken, {
      maxAge: 60 * 60 * 24 * 30,
      path: "/",
      sameSite: "lax",
      secure: request.url.startsWith("https://")
    })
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

### 7. Try it

Start your app and open `/sign-up`. The code is printed in the terminal until you add an email provider.

The [example app](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1) also has passwords, passkeys, password reset, account settings and security headers.

## Send emails

Pass `sendEmail` to send real emails with any provider:

```ts
export const auth = createAuth({
  database: authDatabase,
  sendEmail: async (toEmailAddress, subject, body) => {
    // Call your email provider here.
  }
})
```

## Options

| Option                  | Default                 | What it does                                                                        |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `database`              | Required                | Runs the SQL. See step 1.                                                           |
| `basePath`              | `/auth`                 | Where the auth route lives. Set the same value in `createAuthClient`.               |
| `sendEmail`             | Prints to the terminal  | Sends an email.                                                                     |
| `origin`                | The request's origin    | Your app's URL. Passkeys are tied to its domain.                                    |
| `clientIPAddressHeader` | `X-Real-IP`             | The header with the visitor's IP address, such as `CF-Connecting-IP` on Cloudflare. |
| `requestIdHeader`       | `X-Railway-Request-Id`  | The header with the request ID.                                                     |
| `logs`                  | Errors and cleanup runs | Which events are logged.                                                            |

`createAuthClient` takes `basePath` and `baseURL`. `baseURL` is the auth server's URL and defaults to the current site.

## Auth server on a different domain

On the auth server, set `origin` to your app's URL. Only that site can then call it from another domain:

```ts
export const auth = createAuth({
  database: authDatabase,
  origin: "https://app.example.com"
})
```

Browsers check with the server before sending requests to another domain, so the route also needs `OPTIONS`:

```ts
handlers: {
  POST: ({ request }) => auth.handleRequest(request),
  OPTIONS: ({ request }) => auth.handleRequest(request)
}
```

In your app, set `baseURL` to the auth server's URL:

```ts
export const authClient = createAuthClient({ baseURL: "https://auth.example.com" })
```

The session cookie is saved on your app's domain. To read the signed-in user there, call `createAuth` in your app with the same database.

## License

`@auth-ts/auth` and the example are based on Pilcrow's MIT-licensed code. See [`packages/auth/LICENSE`](https://github.com/auth-ts/auth-ts/blob/main/packages/auth/LICENSE) and [`examples/tanstack-start-d1/LICENSE`](https://github.com/auth-ts/auth-ts/blob/main/examples/tanstack-start-d1/LICENSE). Everything else is under the [Apache License 2.0](https://github.com/auth-ts/auth-ts/blob/main/LICENSE).
