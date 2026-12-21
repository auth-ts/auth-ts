# auth.ts

Pilcrow's authentication architecture, packaged for TypeScript, with your own database and your own UI.

Sign-up, sign-in and account management for TypeScript apps, running on your own server and database. `@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

- Sign in with a password, an emailed code, a passkey, or an account from Google, GitHub or another OAuth provider
- Email verification and password reset
- Identity checks before changing an email address, managing passkeys and connected accounts, or deleting an account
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

| Option       | What it adds                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `password`   | Sign in with a password, change it and reset it.                                                                        |
| `signinCode` | Sign in with a code sent by email.                                                                                      |
| `passkey`    | Sign in with a passkey. Needs `password` or `signinCode` too, so a lost passkey locks nobody out.                       |
| `oauth`      | [Sign in with Google, GitHub and others](#sign-in-with-google-github-and-others). Needs `password` or `signinCode` too. |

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

`src/routes/auth/$.ts`

```ts
import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../lib/auth"

export const Route = createFileRoute("/auth/$")({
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

Run all three again when you turn a sign-in method on or off, or update `@auth-ts/auth`. The first one replaces `auth-schema.ts`, so keep your own tables in another file. If your config isn't in a file named `auth.ts`, pass it with `--config`.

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

The [example app](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1) also has passwords, passkeys, Google and GitHub, password reset and account settings. There's a [Neon version](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-neon) too.

## Sign in with Google, GitHub and others

You configure each provider in `createAuth`. There is no list of supported providers. You can add any that gives you a client ID and secret, and has the usual OAuth 2.0 authorization code flow.

### Add Google

Create an OAuth client in the [Google Cloud console](https://console.cloud.google.com/auth/clients). Add this as an authorized redirect URI, and the same path on your own domain:

```text
http://localhost:3000/auth/callback/google
```

Put the client ID and secret in your environment variables. Then add this in `src/lib/auth.ts`:

```ts
export const auth = createAuth({
  // your other settings
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorizationURL: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenURL: "https://oauth2.googleapis.com/token",
      scopes: ["openid", "email", "profile"],
      async getUser(accessToken) {
        const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` }
        })

        if (!response.ok) {
          throw new Error(`Google returned status code ${response.status}`)
        }

        const user = (await response.json()) as {
          sub: string
          email?: string
          email_verified?: boolean
          hd?: string
          name?: string
          picture?: string
        }

        return {
          id: user.sub,
          label: user.email ?? user.sub,
          emailAddress: user.email ?? null,
          emailAddressVerified:
            user.email_verified === true &&
            (user.email?.endsWith("@gmail.com") === true || Boolean(user.hd)),
          name: user.name,
          image: user.picture
        }
      }
    }
  }
})
```

Google only knows for sure who owns an address if it's a Gmail or Google Workspace one, so this treats the others as unverified.

### Add GitHub

Create an OAuth app in your [GitHub settings](https://github.com/settings/developers), with this as the callback URL:

```text
http://localhost:3000/auth/callback/github
```

Then add this next to `google`:

```ts
github: {
  clientId: process.env.GITHUB_CLIENT_ID!,
  clientSecret: process.env.GITHUB_CLIENT_SECRET!,
  authorizationURL: "https://github.com/login/oauth/authorize",
  tokenURL: "https://github.com/login/oauth/access_token",
  scopes: ["user:email"],
  async getUser(accessToken) {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "my-app"
    }

    const [userResponse, emailsResponse] = await Promise.all([
      fetch("https://api.github.com/user", { headers }),
      fetch("https://api.github.com/user/emails", { headers })
    ])

    if (!userResponse.ok || !emailsResponse.ok) {
      throw new Error(
        `GitHub returned status codes ${userResponse.status} and ${emailsResponse.status}`
      )
    }

    const user = (await userResponse.json()) as { id: number; login: string; name: string | null; avatar_url: string }

    const emails = (await emailsResponse.json()) as {
      email: string
      primary: boolean
      verified: boolean
    }[]

    if (typeof user.id !== "number") {
      throw new Error("GitHub returned no user ID")
    }

    const primaryEmail = emails.find((email) => email.primary)

    return {
      id: String(user.id),
      label: user.login,
      emailAddress: primaryEmail?.email ?? null,
      emailAddressVerified: primaryEmail?.verified === true,
      name: user.name,
      image: user.avatar_url
    }
  }
}
```

### Create the tables

[Run the three commands](#2-create-the-tables) again. You only do this for your first provider. Adding another one needs no migration.

### Add the button

Add this to your sign-in page:

```tsx
async function signInWithGoogle() {
  const result = await authClient.sendAction("start_oauth_signin", {
    provider: "google",
    redirectURL: "/account",
    errorURL: "/finish-sign-up"
  })

  if (!result.ok) {
    alert(result.errorCode)
    return
  }

  window.location.href = result.values.authorizationURL
}
```

```tsx
<button type="button" onClick={signInWithGoogle}>
  Sign in with Google
</button>
```

They come back to `redirectURL` signed in. New people get an account. If someone already has an account with the same email address, and the provider has verified it, the two are connected.

If something is missing or goes wrong, they come back to `errorURL` with `?error=` and one of these:

| Error                        | What it means                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `email_address_not_verified` | The provider hasn't verified their email address. We sent it a code.                                                                  |
| `email_address_not_set`      | The provider gave no email address you can use. Ask for one.                                                                          |
| `email_address_already_used` | The provider hasn't verified the email address, and it has an account. They can sign in to it another way, then connect the provider. |
| `access_denied`              | They cancelled.                                                                                                                       |
| `invalid_state`              | They took too long, or opened an old link. If we can't tell where they started, they come back to `/` instead.                        |
| Any other                    | Ask them to try again.                                                                                                                |

This page handles all of them:

`src/routes/finish-sign-up.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { authClient } from "../lib/auth-client"

export const Route = createFileRoute("/finish-sign-up")({
  validateSearch: (search) => ({ error: String(search.error) }),
  component: FinishSignUpPage
})

function FinishSignUpPage() {
  const { error } = Route.useSearch()
  const [codeSent, setCodeSent] = useState(error === "email_address_not_verified")

  async function setEmailAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = String(new FormData(event.currentTarget).get("email"))
    const result = await authClient.sendAction("set_oauth_signin_email_address", { emailAddress })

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

  if (codeSent) {
    return (
      <form key="code" onSubmit={verifyCode}>
        <h1>Verify your email address</h1>
        <input name="code" placeholder="Code" autoComplete="one-time-code" required />
        <button>Create account</button>
      </form>
    )
  }

  if (error === "email_address_not_set") {
    return (
      <form key="email" onSubmit={setEmailAddress}>
        <h1>Set your email address</h1>
        <input name="email" type="email" placeholder="Email address" required />
        <button>Continue</button>
      </form>
    )
  }

  return (
    <>
      <h1>We couldn't sign you in</h1>
      <p>{error}</p>
      <a href="/sign-in">Try again</a>
    </>
  )
}
```

### Connect and disconnect accounts

`auth.getUserOAuthAccounts(userId)` returns the accounts someone has connected. They can connect several from one provider, and `label` tells them apart. Their email address in your app never changes, even if the provider's is different.

Both flows first confirm it's them with an email code. This connects a Google account:

```ts
await authClient.sendAction("start_oauth_account_connection", {
  provider: "google",
  redirectURL: "/account",
  errorURL: "/account"
})

await authClient.sendAction("issue_identity_verification_email_code")
```

Ask for the code, then send them to Google:

```ts
await authClient.sendAction("verify_identity_verification_email_code", { emailCode })

const result = await authClient.sendAction("issue_oauth_account_connection_authorization_url")

if (result.ok) {
  window.location.href = result.values.authorizationURL
}
```

They have an hour to finish. If the account belongs to someone else, they come back with `oauth_account_already_used`.

This disconnects one:

```ts
await authClient.sendAction("start_oauth_account_disconnection", { oauthAccountId })

await authClient.sendAction("issue_identity_verification_email_code")
```

```ts
await authClient.sendAction("verify_identity_verification_email_code", { emailCode })

await authClient.sendAction("confirm_oauth_account_disconnection")
```

Check `result.ok` after each one, as on the other pages. Disconnecting the last account is fine, because they can still sign in with a code or reset their password. If they sign in with the provider again and it has the same verified email address, the account is connected again.

### Get up-to-date info

`label` is updated each time someone signs in with the provider. If their `name` or `image` is empty in your `user` table, it's filled in then too. To do this at any time, call this on the server:

```ts
const oauthUser = await auth.getOAuthUser(oauthAccount.id)
```

It calls your `getUser` and returns everything it returned. So you can add your own fields to `getUser`, such as `company: user.company`, and get them back here with their types. Your own fields aren't stored.

It throws an error if the provider doesn't answer or they removed your app's access. It's a request to the provider, so to show a list of accounts, use `label`.

### Call the provider's API

The provider's tokens are stored encrypted. This returns a working access token on the server, and refreshes it first if it has expired:

```ts
const accessToken = await auth.getOAuthAccessToken(oauthAccount.id)
```

It throws `InvalidOAuthAccessTokenError` if the token has expired or can't be read anymore. Ask them to sign in with the provider again. If the provider is down, it throws another error, and you can try again later.

If two requests refresh the same token at once, one waits up to 3 seconds for the other. If the provider is slower than that, it throws `InvalidOAuthAccessTokenError` too, so try once more before you ask them to sign in.

Google only gives a refresh token if you add this to `google`:

```ts
authorizationParams: { access_type: "offline", prompt: "consent" }
```

The tokens are encrypted with a key made from `clientSecret`. If you change the secret, everyone can still sign in, but their stored tokens can't be read until they do.

### Add your own provider

Pick a name for it, such as `acme`. Its callback URL is then `/auth/callback/acme`. The name is stored with each account, so don't change it later.

```ts
acme: {
  clientId: process.env.ACME_CLIENT_ID!,
  clientSecret: process.env.ACME_CLIENT_SECRET!,
  authorizationURL: "https://acme.com/oauth/authorize",
  tokenURL: "https://acme.com/oauth/token",
  scopes: ["profile", "email"],
  async getUser(accessToken) {
    const response = await fetch("https://acme.com/api/me", {
      headers: { Authorization: `Bearer ${accessToken}` }
    })

    if (!response.ok) {
      throw new Error(`Acme returned status code ${response.status}`)
    }

    const user = (await response.json()) as {
      id: string
      username: string
      email: string | null
      email_verified: boolean
      name: string | null
      avatar_url: string | null
    }

    return {
      id: user.id,
      label: user.username,
      emailAddress: user.email,
      emailAddressVerified: user.email_verified,
      name: user.name,
      image: user.avatar_url
    }
  }
}
```

`getUser` returns who signed in:

- `id` is the provider's ID for them. Use one that never changes, not a username or an email address.
- `label` is what you show in their list of accounts.
- `emailAddress` is `null` if the provider doesn't give one.
- `name` and `image` are optional. `auth.getUser(userId)` returns them, and they're `null` until someone signs in with a provider that has them. They never replace a name or image that's already there.
- `emailAddressVerified` must only be `true` if the provider has checked that the address is theirs. It signs them in to the account with that address, so a wrong `true` lets people into other accounts.

These settings are optional:

| Setting                   | What it does                                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                 | `false` turns the provider off for a while. The accounts stay connected, and people can still disconnect them.                     |
| `authorizationParams`     | Extra parameters for `authorizationURL`.                                                                                           |
| `tokenEndpointAuthMethod` | `"client_secret_basic"` sends the client secret in a header. By default it goes in the body.                                       |
| `callbackURL`             | The full callback URL. Set it if your proxy doesn't send `X-Forwarded-Proto`, so the provider would get `http` instead of `https`. |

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

### Connected accounts

`oauth` also needs `sendIdentityVerificationEmailCode` in `emailAddress`, from [Email codes](#email-codes). These two are optional, and go there too:

```ts
sendOAuthAccountConnectedNotificationEmail: async (emailAddress, provider, label) => {
  await sendEmail(
    emailAddress,
    "A new account was connected to your account",
    `The ${provider} account "${label}" was connected to your account. If you did not make this change, please secure your account by signing in to your account immediately.`
  )
},
sendOAuthAccountDisconnectedNotificationEmail: async (emailAddress, provider, label) => {
  await sendEmail(
    emailAddress,
    "An account was disconnected from your account",
    `The ${provider} account "${label}" was disconnected from your account. If you did not make this change, please secure your account by signing in to your account immediately.`
  )
}
```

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
