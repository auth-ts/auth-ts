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

This guide adds sign-up and sign-in with email codes to a [TanStack Start](https://tanstack.com/start) app on Cloudflare Workers and D1.

### 1. Add Cloudflare

```bash
pnpm add -D cf @cloudflare/vite-plugin
```

`cloudflare.config.ts`

```ts
import { bindings, defineConfig, triggers } from "cf/config"

export default defineConfig({
  worker: {
    name: "my-app",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ name: "my-app" })
    },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
```

`vite.config.ts`

```ts
import { cloudflare } from "@cloudflare/vite-plugin"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), viteReact()]
})
```

In `tsconfig.json`, add `.cloudflare/types` to `include`, and `vite/client` to `types`.

### 2. Connect the database

Save [`auth-database.ts`](examples/tanstack-start-d1/src/lib/auth-database.ts) as `src/lib/auth-database.ts`. It lets auth.ts use your D1 database and creates the tables for you.

### 3. Create the auth server

`src/lib/auth.ts`

```ts
import { createAuth } from "@auth-ts/auth"
import { authDatabase } from "./auth-database"

export const auth = createAuth({
  database: authDatabase,
  // Cloudflare sends the visitor's IP address in this header. auth.ts uses it to block spam.
  clientIPAddressHeader: "CF-Connecting-IP"
})
```

`src/server.ts`

```ts
import handler from "@tanstack/react-start/server-entry"
import { auth } from "./lib/auth"

export default {
  async fetch(request: Request): Promise<Response> {
    return (await auth.handleRequest(request)) ?? handler.fetch(request)
  },
  async scheduled(): Promise<void> {
    await auth.clearData()
  }
}
```

`handleRequest` handles the requests your pages send. `clearData` deletes expired data once a day.

### 4. Call it from the browser

`src/lib/auth-client.ts`

```ts
export async function sendAction(action: string, values: object): Promise<Record<string, string>> {
  const response = await fetch("/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, values })
  })
  const result = (await response.json()) as {
    ok: boolean
    errorCode: string
    values: Record<string, string>
  }
  if (!result.ok) {
    alert(result.errorCode)
    throw new Error(result.errorCode)
  }
  return result.values
}

export function signIn(authSessionToken: string): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `auth_session_token=${authSessionToken}; Max-Age=2592000; SameSite=Lax; Path=/${secure}`
  window.location.href = "/account"
}
```

### 5. Add sign-up

`src/routes/sign-up.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { sendAction, signIn } from "../lib/auth-client"

export const Route = createFileRoute("/sign-up")({ component: SignUpPage })

function SignUpPage() {
  const [signupSessionToken, setSignupSessionToken] = useState("")

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = new FormData(event.currentTarget).get("email")
    const values = await sendAction("start_signup", { emailAddress })
    setSignupSessionToken(values.signupSessionToken)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))
    await sendAction("verify_signup_email_address_verification_code", {
      signupSessionToken,
      verificationCode: code.replace("-", "")
    })
    const values = await sendAction("complete_signup_without_passkey_registration", {
      signupSessionToken
    })
    signIn(values.authSessionToken)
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

### 6. Add sign-in

`src/routes/sign-in.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { sendAction, signIn } from "../lib/auth-client"

export const Route = createFileRoute("/sign-in")({ component: SignInPage })

function SignInPage() {
  const [emailCodeSigninSessionToken, setEmailCodeSigninSessionToken] = useState("")

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = new FormData(event.currentTarget).get("email")
    const values = await sendAction("start_email_code_signin", { emailAddress })
    setEmailCodeSigninSessionToken(values.emailCodeSigninSessionToken)
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get("code"))
    const values = await sendAction("verify_email_code_signin_email_code", {
      emailCodeSigninSessionToken,
      emailCode: code.replace("-", "").toUpperCase()
    })
    signIn(values.authSessionToken)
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

### 7. Show the signed-in user

`auth.pages.account` returns the signed-in user, or a redirect to `/sign-in`.

`src/routes/account.tsx`

```tsx
import { createFileRoute, redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { appendResponseHeader, getRequest } from "@tanstack/react-start/server"
import { auth } from "../lib/auth"
import { sendAction } from "../lib/auth-client"

const loadAccount = createServerFn().handler(async () => {
  const result = await auth.pages.account(getRequest())
  for (const cookie of result.cookies) {
    appendResponseHeader("Set-Cookie", cookie)
  }
  if ("redirect" in result) {
    throw redirect({ href: result.redirect })
  }
  return result.data
})

export const Route = createFileRoute("/account")({
  loader: () => loadAccount(),
  component: AccountPage
})

function AccountPage() {
  const { authSessionToken, userEmailAddress } = Route.useLoaderData()

  async function signOut() {
    await sendAction("sign_out", { authSessionToken })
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

### 8. Try it

```bash
pnpm vite dev
```

Open `/sign-up`. The code is printed in the terminal until you add an email provider.

The [example app](examples/tanstack-start-d1) also has passwords, passkeys, password reset, account settings and security headers.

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
