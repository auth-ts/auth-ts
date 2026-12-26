# auth.ts

Pilcrow's authentication architecture, packaged for TypeScript, with your own database and your own UI.

Sign-up, sign-in and account management for TypeScript apps, running on your own server and database. `@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless auth examples.

- Sign in with a password, a code sent by email or text, a passkey, or an account from Google, GitHub or another OAuth provider
- Accounts with an email address, a phone number or both
- Usernames, with a check for whether one is available
- Email and phone verification, and password reset
- Identity checks with a passkey, a code or a connected account before sensitive changes
- Works with [Drizzle](https://orm.drizzle.team) on SQLite and Postgres, and with [MongoDB](https://authts.dev/docs/database#mongodb)

Explore the [guides](https://authts.dev/docs), [configurator](https://authts.dev/docs/configurator) and [action reference](https://authts.dev/docs/reference/actions).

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

This prints the codes in the terminal. [Send emails](#send-emails) shows how to send them.

The sign-up and sign-in pages in this guide use two of these four functions:

- **`sendSignupEmailAddressVerificationCodeEmail`** sends the code for a new account.
- **`sendSigninEmailCode`** sends the code each time someone signs in.

The other two are for later, when a signed-in user changes their account. Their actions already work without a page for them, so `createAuth` asks for both now:

- **`sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail`** sends a code to the new address when someone [changes their email address](https://authts.dev/docs/account/email).
- **`sendIdentityVerificationEmailCode`** sends a code to [confirm it's them](#confirm-its-them) before a sensitive change, such as deleting their account.

`db` is your Drizzle database, on SQLite or Postgres. Drizzle 0.45 and 1.0 both work. `setCookie` lets auth.ts renew the session cookie, so people who keep using your app stay signed in. Drizzle's SQLite proxy needs its `batch` function, and its Postgres proxy doesn't work.

Every sign-in method is off until you add it:

| Option       | What it adds                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `password`   | Sign in with a password, change it and reset it. Needs `emailAddress` or [`phoneNumber`](#phone-numbers).                                      |
| `signinCode` | Sign in with a code sent by email or text. Needs `emailAddress` or [`phoneNumber`](#phone-numbers).                                            |
| `oauth`      | [Sign in with Google, GitHub and others](#sign-in-with-google-github-and-others). It can be the [only method](#only-google-github-and-others). |
| `passkey`    | Sign in with a passkey. Needs one of the others too, because people add a passkey to an account they already have.                             |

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

Run all three again when you turn a sign-in method on or off, or update `@auth-ts/auth`. The first one replaces `auth-schema.ts`, so keep your own tables in another file. Keep `auth-schema.ts` in Git: it's how `generate` knows [what you would lose](https://authts.dev/docs/database#if-auth-schemats-is-missing). If your config isn't in a file named `auth.ts`, pass it with `--config`.

You can change `name` and `picture` in the `user` table yourself. Set `updated_at` in the same query, because there's no trigger that does it. [The guide](https://authts.dev/docs/database#change-users-in-your-own-code) has an example.

### 3. Call it from the browser

`src/lib/auth-client.ts`

```ts
import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

export const authClient = createAuthClient<typeof auth>()
```

`authClient.sendAction()` calls the server. Action names, values and error codes are all typed. The server sets and clears the session cookies. They are `HttpOnly`, so scripts on your pages can't read them.

`import type` only imports the type, so your server code stays out of the browser bundle. With it, your editor suggests the actions for the methods you configured. It also reports an error if you send a phone number, email address or username your app isn't set up for.

On the server, `auth` only has [the functions](https://authts.dev/docs/reference/server) for what you've configured too.

Use `createAuthClient()` for the full action list, when the client can't import the type of your server. That can be an app in another repository, or code that several apps with different methods share. Both call the same endpoint, and the server still refuses the actions of a method that is off.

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

This function returns the session, or sends visitors without one to sign in. Every page that needs a signed-in user can use it:

`src/lib/session.ts`

```ts
import { InvalidSessionTokenError } from "@auth-ts/auth"
import { redirect } from "@tanstack/react-router"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "./auth"

export async function requireSession() {
  try {
    const { session } = await auth.validateRequestSessionToken(getRequest())
    return session
  } catch (error) {
    if (error instanceof InvalidSessionTokenError) {
      throw redirect({ href: "/sign-in" })
    }

    throw error
  }
}
```

The page's loader calls `loadAccount()`, which runs on the server. It calls `requireSession()` before reading the email address:

`src/routes/account.tsx`

```tsx
import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { requireSession } from "../lib/session"

const loadAccount = createServerFn().handler(async () => {
  const session = await requireSession()
  const user = await auth.getUser(session.userId)
  return { userEmailAddress: user.emailAddress }
})

export const Route = createFileRoute("/account")({
  loader: () => loadAccount(),
  component: AccountPage
})

function AccountPage() {
  const { userEmailAddress } = Route.useLoaderData()

  async function signOut() {
    const result = await authClient.sendAction("sign_out")
    if (!result.ok) {
      alert(result.errorCode)
      return
    }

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

The [example app](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-d1) also has passwords, passkeys, usernames, Google and GitHub, password reset and account settings. There are [Neon](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-neon) and [MongoDB](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-mongodb) versions too.

## Phone numbers

People can use a phone number next to their email address, or in place of it. auth.ts makes the codes, and you send the texts with a provider such as Twilio.

### Only phone numbers

This is a complete `src/lib/auth.ts` for an app where people sign up with a phone number, and sign in with a code or a password:

```ts
import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"

export const auth = createAuth({
  database: { db },
  phoneNumber: {
    sendSignupPhoneNumberVerificationCode: async (phoneNumber, verificationCode) => {
      console.log(phoneNumber, `Your phone number verification code is: ${verificationCode}`)
    },
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: async (phoneNumber, verificationCode) => {
      console.log(phoneNumber, `Your phone number verification code is: ${verificationCode}`)
    },
    sendIdentityVerificationPhoneCode: async (phoneNumber, phoneCode) => {
      console.log(phoneNumber, `Your sign-in code is: ${phoneCode}`)
    }
  },
  signinCode: {
    sendSigninPhoneCode: async (phoneNumber, phoneCode) => {
      console.log(phoneNumber, `Your sign-in code is: ${phoneCode}`)
    }
  },
  password: {
    sendPasswordResetPhoneCode: async (phoneNumber, phoneCode) => {
      console.log(phoneNumber, `Your password reset code is: ${phoneCode}`)
    }
  },
  setCookie
})
```

Leave out `signinCode` or `password` if you don't want both. Then [create the tables](#2-create-the-tables).

### Phone numbers and email addresses

Set both `emailAddress` and `phoneNumber`. `signinCode` and `password` then take the function for email, the one for text, or both:

```ts
signinCode: {
  sendSigninEmailCode: async (emailAddress, emailCode) => {
    console.log(emailAddress, `Your sign-in code is: ${emailCode}`)
  },
  sendSigninPhoneCode: async (phoneNumber, phoneCode) => {
    console.log(phoneNumber, `Your sign-in code is: ${phoneCode}`)
  }
}
```

If you leave one out, codes aren't sent that way. For example, without `sendPasswordResetPhoneCode`, people can sign in with their phone number and password but can't reset the password by text.

The two identity check functions are different. With `signinCode`, `passkey` or `oauth`, you need both `sendIdentityVerificationEmailCode` and `sendIdentityVerificationPhoneCode`, because some people only have an email address and others only have a phone number.

An account can start with either one and add the other later. A phone number or email address can only be on one account, and two accounts are never merged. So someone who signs up with their email address and later with their phone number has two accounts.

### Sign up

Phone numbers have to look like `+14155550123`: a plus sign, the country code and the number, with nothing in between. Clean up what people type before you send it:

```ts
const phoneNumber = value.replace(/[\s().-]/g, "")

const result = await authClient.sendAction("start_signup", { phoneNumber })
```

Then ask for the code:

```ts
const verifyResult = await authClient.sendAction("verify_signup_phone_number_verification_code", {
  verificationCode
})
```

After that, `set_signup_password` or `complete_signup_without_passkey_registration` creates the account, as with an email address. To send the code again, call `send_signup_phone_number_verification_code`.

### Sign in

With a code:

```ts
const result = await authClient.sendAction("start_phone_code_signin", { phoneNumber })
```

```ts
const result = await authClient.sendAction("verify_phone_code_signin_phone_code", { phoneCode })
```

With a password:

```ts
const result = await authClient.sendAction("sign_in", { phoneNumber, password })
```

### Reset a password

```ts
const result = await authClient.sendAction("start_password_reset", { phoneNumber })
```

```ts
const result = await authClient.sendAction("verify_password_reset_phone_code", { phoneCode })
```

Then call `set_password_reset_new_password` with a `newPassword`.

### Add or change a phone number

First [confirm it's them](#confirm-its-them), starting with `start_phone_number_update`. They can use a text for that too:

```ts
await authClient.sendAction("issue_identity_verification_phone_code")
```

```ts
await authClient.sendAction("verify_identity_verification_phone_code", { phoneCode })
```

Then ask for the new number, which gets a code. The number changes once they enter it:

```ts
await authClient.sendAction("set_phone_number_update_new_phone_number", { newPhoneNumber })
```

```ts
await authClient.sendAction("verify_phone_number_update_new_phone_number_verification_code", {
  verificationCode
})
```

`auth.getUser(userId)` returns the number as `phoneNumber`. It's `null` if they don't have one, and it's always verified.

### Codes and limits

Texted codes are six digits and last 10 minutes. Sending one again makes a new code, and the last one stops working. This is the same for emailed codes.

Texts cost money, so there are extra limits. A number gets one text every 30 seconds. Codes to [confirm it's them](#confirm-its-them) have their own 30 seconds, so a stranger who asks for sign-in codes can't hold them up. An IP address can ask for 6 texts, until there were none for 45 minutes. The limit for IP addresses only works if your app gets the visitor's IP address, so check `clientIPAddressHeader` in the [options](#options).

### Before you go live

- **Set a spending limit** at your text message provider, and only allow the countries your users are in. Scammers make apps text expensive numbers and take a share of the cost.
- **A text is weaker than a passkey.** Someone can take over a phone number by tricking the phone company into moving it to their SIM card. Phone companies also give old numbers to new people. Whoever has the number can sign in to the account and reset its password. Suggest a passkey, and leave out `sendPasswordResetPhoneCode` if that's too risky for your app.
- **Notices are only sent by email,** such as "new sign-in". Someone without an email address doesn't get them.

## Usernames

People can choose a username after they sign up, and use it to sign in with their password. Turn it on in `src/lib/auth.ts`:

```ts
export const auth = createAuth({
  // your other settings
  username: {}
})
```

Then [create the tables](#2-create-the-tables) again. This adds two columns to `user`:

| Column             | Example      | What it is                                                                                |
| ------------------ | ------------ | ----------------------------------------------------------------------------------------- |
| `username`         | `daveycodez` | Always lowercase, and only one person can have it. Use it in links and to look people up. |
| `display_username` | `DaveyCodez` | The username the way they typed it. Show this one.                                        |

`auth.getUser(userId)` returns them as `username` and `displayUsername`. Both are `null` until the person chooses one.

Usernames have 3 to 31 characters: letters, numbers, `-` and `_`.

### Choose a username

`set_username` saves someone's first username. It works for anyone who is signed in, however they signed up:

```ts
const result = await authClient.sendAction("set_username", { username })

if (!result.ok && result.errorCode === "username_already_used") {
  alert("This username is already taken.")
}
```

To require one, check `user.username` in your pages and send people without one to your "choose a username" page.

`set_username` can also change the capitals later. For a different name, first [confirm it's them](#confirm-its-them), starting with `start_username_update`. Then save it:

```ts
await authClient.sendAction("set_username_update_new_username", { newUsername })
```

Removing a username only removes the one they had when they started. If they saved another one since, also just other capitals, it returns `conflict` and the new one stays.

### Check a username while they type

`check_username_availability` tells you if a username is free. Wait until the person stops typing before you send it:

```tsx
const [username, setUsername] = useState("")
const [available, setAvailable] = useState<boolean | null>(null)

useEffect(() => {
  setAvailable(null)
  let outdated = false

  const timeout = setTimeout(async () => {
    try {
      const result = await authClient.sendAction("check_username_availability", { username })

      if (!outdated && result.ok) {
        setAvailable(result.values.available)
      }
    } catch (error) {
      console.error(error)
    }
  }, 300)

  return () => {
    outdated = true
    clearTimeout(timeout)
  }
}, [username])
```

`outdated` ignores an answer that arrives after they've typed something else. If the request fails, `available` stays `null`. A username that isn't allowed returns the error code `invalid_username`. The person's own username counts as taken.

This works without signing in, so you can also use it on your sign-up page. It means anyone can find out whether a username exists.

Someone else can still take the username before the form is sent, so always handle `username_already_used` too.

### Sign in with a username

```ts
const result = await authClient.sendAction("sign_in", { username, password })
```

Capitals don't matter here. Sign-in codes still need the email address or phone number.

### Reset a password with a username

```ts
const result = await authClient.sendAction("start_password_reset", { username })
```

The code goes to the account's email address, or to its phone number if there's no email address. If you only have one of the two functions for sending reset codes, that's the one it uses. An account with nowhere to send the code returns `user_not_found`.

On the server, `passwordResetSession` tells you which one it was, so you can show the right page:

```ts
const { passwordResetSession } = await auth.validateRequestPasswordResetToken(request)
const sentByEmail = passwordResetSession.emailCodeHash !== null
```

Usernames are public, so anyone could type one in. Don't show them the email address or phone number the code was sent to. `startedWithUsername` tells you when to hide it:

```ts
const userEmailAddress = passwordResetSession.startedWithUsername
  ? null
  : await auth.getPasswordResetUserEmailAddress(passwordResetSession.id)
```

When it's `null`, say "We sent a code to the email address on your account".

## Sign in with Google, GitHub and others

You configure each provider in `createAuth`. There is no list of supported providers. You can add any that gives you a client ID and secret, and has the usual OAuth 2.0 authorization code flow.

### Add Google

Create an OAuth client in the [Google Cloud console](https://console.cloud.google.com/auth/clients). Add this as an authorized redirect URI, and the same path on your own domain:

```text
http://localhost:3000/api/auth/callback/google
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
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000)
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
          name: user.name ?? null,
          picture: user.picture ?? null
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
http://localhost:3000/api/auth/callback/github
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
      fetch("https://api.github.com/user", {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000)
      }),
      fetch("https://api.github.com/user/emails", {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000)
      })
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
      picture: user.avatar_url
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
    provider: "google"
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

They come back to `/`, signed in or with an [error](#if-something-goes-wrong). To send them somewhere else, add either URL, or both:

```ts
const result = await authClient.sendAction("start_oauth_signin", {
  provider: "google",
  redirectURL: "/account",
  errorURL: "/sign-in"
})
```

`redirectURL` is for when it works, and `errorURL` for when it doesn't. Each one is `/` if you leave it out, even if you set the other. They have to be on your site or in `trustedOrigins`. If an app on another site in `trustedOrigins` starts the sign-in, `/` is that app's home page.

These aren't the callback URL you gave the provider. The provider always sends people to `/api/auth/callback/google` first. auth.ts finishes the sign-in there, then sends them to one of these.

New people get an account. If someone already has an account with the same email address, and the provider has verified it, the two are connected. You can [turn that off](#dont-connect-accounts-automatically).

A new account only gets an email address if the provider has verified it. Otherwise `emailAddress` is `null` on the user, so your pages need to handle that. An address with uppercase letters isn't stored either. They can [add an email address](#add-an-email-address-later) later.

#### If something goes wrong

They come back to `errorURL` with `?error=` and one of these. Show a message on that page, which is your home page if you left `errorURL` out:

| Error                        | What it means                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email_address_already_used` | The email address has an account, and the provider hasn't verified it or [can't connect to it](#dont-connect-accounts-automatically). They can sign in another way, then connect the provider. |
| `signup_not_allowed`         | They have no account, and your [`allowSignup` option](#restrict-sign-up) refused a new one.                                                                                                    |
| `access_denied`              | They cancelled.                                                                                                                                                                                |
| `invalid_state`              | They took too long, or opened an old link. If we can't tell where they started, they come back to `/` instead.                                                                                 |
| Any other                    | Ask them to try again.                                                                                                                                                                         |

### Don't connect accounts automatically

By default, someone who signs in with a new provider gets the account that has the same verified email address. To turn that off for one provider, add this to its settings:

```ts
google: {
  automaticLinking: false
  // the rest stays the same
}
```

If the address already has an account, they now come back with `email_address_already_used`, and nothing changes in that account. Tell them to sign in the way they usually do, then [connect the provider](#connect-and-disconnect-accounts) from their account settings.

It only stops connecting by email address:

- Accounts that are already connected can still sign in and confirm it's them.
- New people can still sign up with the provider, if [`allowSignup`](#restrict-sign-up) lets them. If their email address already has an account, they get `email_address_already_used`, even while sign-up is closed.
- People can still connect and disconnect accounts themselves.

An address that the provider hasn't verified is never connected, whatever you set.

### Only Google, GitHub and others

You don't need passwords, codes or emails. This is a complete `src/lib/auth.ts` for an app where Google is the only way to sign in:

```ts
import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"

export const auth = createAuth({
  database: { db },
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorizationURL: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenURL: "https://oauth2.googleapis.com/token",
      scopes: ["openid", "email", "profile"],
      async getUser(accessToken) {
        const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000)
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
          name: user.name ?? null,
          picture: user.picture ?? null
        }
      }
    }
  },
  setCookie
})
```

Add more providers next to `google`. To let people add a passkey to their account, add this:

```ts
passkey: {
}
```

Without `emailAddress`, no emails are sent. Signing up with an email address and changing it are turned off.

To offer Google next to passwords and codes instead, keep `emailAddress` and add the methods you want:

```ts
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
  password: {
    sendPasswordResetEmailCodeEmail: async (emailAddress, emailCode) => {
      console.log(emailAddress, `Your password reset code is: ${emailCode}`)
    }
  },
  signinCode: {
    sendSigninEmailCode: async (emailAddress, emailCode) => {
      console.log(emailAddress, `Your sign-in code is: ${emailCode}`)
    }
  },
  passkey: {},
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorizationURL: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenURL: "https://oauth2.googleapis.com/token",
      scopes: ["openid", "email", "profile"],
      async getUser(accessToken) {
        const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000)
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
          name: user.name ?? null,
          picture: user.picture ?? null
        }
      }
    }
  },
  setCookie
})
```

### Confirm it's them

Before a sensitive change, people confirm it's them. They can use a passkey, a code sent to their email address or phone number, or an account they've connected. This deletes an account after confirming with Google:

```ts
await authClient.sendAction("start_account_deletion")

const result = await authClient.sendAction("issue_identity_verification_oauth_authorization_url", {
  provider: "google",
  redirectURL: "/delete-account",
  errorURL: "/account"
})

if (result.ok) {
  window.location.href = result.values.authorizationURL
}
```

If you leave out `redirectURL` or `errorURL`, they come back to `/` instead. On `/delete-account`, a button does this:

```ts
await authClient.sendAction("confirm_account_deletion")
```

The other changes work the same way. Start with the first action, and call the second when they're back:

| Change                                  | Start with                          | When they're back                                      |
| --------------------------------------- | ----------------------------------- | ------------------------------------------------------ |
| Delete the account                      | `start_account_deletion`            | `confirm_account_deletion`                             |
| Add, change or remove the email address | `start_email_address_update`        | `set_email_address_update_new_email_address`           |
| Add, change or remove the phone number  | `start_phone_number_update`         | `set_phone_number_update_new_phone_number`             |
| Change or remove the username           | `start_username_update`             | `set_username_update_new_username`                     |
| Set a first password                    | `start_password_update`             | `set_password_update_new_password`                     |
| Add a passkey                           | `start_passkey_registration`        | `set_passkey_registration_passkey_webauthn_credential` |
| Delete a passkey                        | `start_passkey_deletion`            | `confirm_passkey_deletion`                             |
| Allow only passkeys, or stop            | `start_passkey_only_update`         | `confirm_passkey_only_update`                          |
| Generate recovery codes                 | `start_recovery_code_generation`    | `confirm_recovery_code_generation`                     |
| Connect an account                      | `start_oauth_account_connection`    | `issue_oauth_account_connection_authorization_url`     |
| Disconnect an account                   | `start_oauth_account_disconnection` | `confirm_oauth_account_disconnection`                  |
| Sign out other devices                  | `start_session_deletion`            | `confirm_session_deletion`                             |

With [two-step verification](#two-step-verification), they use a passkey, or their password and then their second step. The other ways return `two_factor_required`.

Any account they've connected from that provider works. If they pick one that isn't connected, they come back to `errorURL` with `oauth_account_not_connected` and can try again.

Google may not ask for a password if they're already signed in there. So this shows that they can use the account, not that they just typed its password.

### Connect and disconnect accounts

`auth.getUserOAuthAccounts(userId)` returns the accounts someone has connected. They can connect several from one provider, and `label` tells them apart. Their email address in your app never changes, even if the provider's is different.

First [confirm it's them](#confirm-its-them). This connects a Google account, and confirms with GitHub:

```ts
await authClient.sendAction("start_oauth_account_connection", {
  provider: "google",
  redirectURL: "/account",
  errorURL: "/account"
})

const result = await authClient.sendAction("issue_identity_verification_oauth_authorization_url", {
  provider: "github",
  redirectURL: "/connect-account",
  errorURL: "/account"
})

if (result.ok) {
  window.location.href = result.values.authorizationURL
}
```

On `/connect-account`, a button sends them to Google:

```ts
const result = await authClient.sendAction("issue_oauth_account_connection_authorization_url")

if (result.ok) {
  window.location.href = result.values.authorizationURL
}
```

They have an hour to finish. If the account belongs to someone else, they come back with `oauth_account_already_used`.

This disconnects one, and confirms with an email code:

```ts
await authClient.sendAction("start_oauth_account_disconnection", { oauthAccountId })

await authClient.sendAction("issue_identity_verification_email_code")
```

```ts
await authClient.sendAction("verify_identity_verification_email_code", { emailCode })

await authClient.sendAction("confirm_oauth_account_disconnection")
```

Check `result.ok` after each one, as on the other pages. If they sign in with the provider again and it has the same verified email address, the account is connected again, unless you set [`automaticLinking: false`](#dont-connect-accounts-automatically).

### Add an email address later

Someone without an email address can add one if you've set `emailAddress`. You don't need `password` or `signinCode` for this. Signing up by email stays off until you add one of those or `passkey`. It's the same flow as changing it. First [confirm it's them](#confirm-its-them), starting with `start_email_address_update`. Then ask for the address, which gets a code:

```ts
await authClient.sendAction("set_email_address_update_new_email_address", { newEmailAddress })
```

The address is added once they enter the code:

```ts
await authClient.sendAction("verify_email_address_update_new_email_address_verification_code", {
  verificationCode
})
```

If the address belongs to another account, the first action returns `email_address_already_used`. The two accounts are never merged.

### Losing access

People can't disconnect their [last way to sign in](#remove-a-way-to-sign-in).

If someone loses access to their Google account, Google has to help them get it back. Suggest that people connect a second account, add a passkey, or add an email address or phone number.

### Get up-to-date info

`label` is updated each time someone signs in with the provider. If their `name` or `picture` is empty in your `user` table, it's filled in then too. To do this at any time, call this on the server:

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

Google only gives a refresh token if you add this to `google`:

```ts
authorizationParams: { access_type: "offline", prompt: "consent" }
```

By default, tokens are encrypted with a key made from `clientSecret`. To encrypt and rotate stored tokens independently of `clientSecret`, set `tokenEncryptionKey` on the provider (at least 32 characters, or an array with the newest key first; older keys and `clientSecret` are still tried on decrypt, and both access tokens and retained refresh tokens are re-encrypted with the primary key on sign-in or refresh). Keep older keys until affected accounts have refreshed their tokens or signed in again. Without `tokenEncryptionKey`, changing `clientSecret` still lets everyone sign in, but the tokens stored before can't be read. Signing in again replaces the access token. The refresh token is only replaced if the provider sends a new one, and without that, access stops the next time the access token has to be refreshed. To keep the stored tokens, set `tokenEncryptionKey` to `[newKey, oldClientSecret]` when you change the secret. This works if the old secret has at least 32 characters.

### Add your own provider

Pick a name for it, such as `acme`. Its callback URL is then `/api/auth/callback/acme`. The name is stored with each account, so don't change it later.

```ts
acme: {
  clientId: process.env.ACME_CLIENT_ID!,
  clientSecret: process.env.ACME_CLIENT_SECRET!,
  authorizationURL: "https://acme.com/oauth/authorize",
  tokenURL: "https://acme.com/oauth/token",
  scopes: ["profile", "email"],
  async getUser(accessToken) {
    const response = await fetch("https://acme.com/api/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000)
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
      picture: user.avatar_url
    }
  }
}
```

`getUser` returns who signed in:

- `id` is the provider's ID for them. Use one that never changes, not a username or an email address.
- `label` is what you show in their list of accounts. It must be non-empty and must not contain ASCII control characters (`0x00`–`0x1f`, `0x7f`).
- `emailAddress` is `null` if the provider doesn't give one.
- `name` and `picture` are optional. `auth.getUser(userId)` returns them, and they're `null` until someone signs in with a provider that has them. They never replace a name or picture that's already there. A non-empty `picture` must be an absolute `http://` or `https://` URL without ASCII control characters; relative paths and other schemes (such as `javascript:` or `data:`) are rejected.
- `emailAddressVerified` must only be `true` if the provider has checked that the address is theirs. It signs them in to the account with that address, so a wrong `true` lets people into other accounts.

These settings are optional:

| Setting                   | What it does                                                                                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                 | `false` turns the provider off for a while. The accounts stay connected, and people can still disconnect them.                                                                            |
| `automaticLinking`        | `false` stops connecting [by email address](#dont-connect-accounts-automatically).                                                                                                        |
| `authorizationParams`     | Extra parameters for `authorizationURL`.                                                                                                                                                  |
| `tokenEndpointAuthMethod` | `"client_secret_basic"` sends the client secret in a header. By default it goes in the body.                                                                                              |
| `tokenEncryptionKey`      | Key or array of keys (at least 32 characters each, newest first) used to encrypt and rotate stored OAuth tokens independently of `clientSecret`.                                          |
| `callbackURL`             | The full URL the provider sends people to, not where they end up in your app. Set it if your proxy doesn't send `X-Forwarded-Proto`, so the provider would get `http` instead of `https`. |

## Remove a way to sign in

People can remove their email address, phone number, username or password. Start the same change as when updating it:

```ts
await authClient.sendAction("start_email_address_update")
```

[Confirm it's them](#confirm-its-them) and ask if they're sure. Then send `null` in place of the new value:

```ts
await authClient.sendAction("set_email_address_update_new_email_address", {
  newEmailAddress: null
})
```

The others are `newPhoneNumber`, `newUsername` and `newPassword`, in the action that otherwise saves the new one. Removing a password takes the current one, like changing it.

People can't remove their last way to sign in. They get `last_signin_method`, also when they delete a passkey or disconnect an account. These count as another way:

- A passkey, if `passkey` is on.
- A connected account, if its provider is turned on.
- Their email address or phone number, if they can get a sign-in code there.
- Their email address or phone number, if they can get a password reset there. This doesn't count when they remove their password.
- Their password, together with their email address, phone number or username.

Removing someone's password isn't the same as turning passwords off for your app. For that, use `enabled: false` in `password`.

## Allow only passkeys

This is optional, and inspired by Pilcrow's book. Ordinary passkeys don't need it. It lets people turn off every other way into their account:

```ts
passkey: {
  allowPasskeyOnly: true
}
```

[Generate the tables again](#2-create-the-tables) after adding it, and apply the migration. People need a passkey and recovery codes before they can turn it on.

### Recovery codes

[Confirm it's them](#confirm-its-them), starting with `start_recovery_code_generation`. Then get the codes:

```ts
const result = await authClient.sendAction("confirm_recovery_code_generation")

if (result.ok) {
  setRecoveryCodes(result.values.recoveryCodes)
}
```

There are 10 codes of 24 letters and digits, and each works once. They can't be read again, so ask people to save them. New codes replace all the old ones. `auth.getUserRecoveryCodeCount(userId)` returns how many are left.

### Turn it on

They confirm with a passkey, starting with this:

```ts
await authClient.sendAction("start_passkey_only_update", { passkeyOnly: true })
```

```ts
await authClient.sendAction("confirm_passkey_only_update")
```

Their password, codes and connected accounts now return `passkey_required`, and other devices are signed out. `passkeyOnly: false` turns it off the same way. `auth.getUser(userId)` returns it as `passkeyOnly`.

**Without their passkeys and their recovery codes, there is no way back in.** Tell people this before they turn it on.

### Use a recovery code

On a page that works without signing in:

```ts
await authClient.sendAction("start_account_recovery", { recoveryCode })
```

This doesn't sign them in yet. They register a new passkey, use it once to check that it works, and name it. That deletes the old passkeys, signs out every device and returns new recovery codes. [The guide](https://authts.dev/docs/account/recover) has every step.

For other accounts, a code only [replaces the second step](#if-they-cant-get-a-code) after a password.

### Turning passkeys off later

With `passkey: { enabled: false, allowPasskeyOnly: true }`, people who only allow passkeys can't sign in until you turn it back on. Before you remove `allowPasskeyOnly`, follow [these steps](https://authts.dev/docs/database#stop-allowing-passkey-only-accounts). Otherwise the server refuses every action while someone still needs a passkey.

## Two-step verification

This is optional. After their password, people also enter a code from an authenticator app, an email or a text. It only protects passwords: signing in with a passkey, a code or a provider stays as it is.

```ts
password: {
  // your other settings
  twoFactor: {
    sendTwoFactorEmailCode: async (emailAddress, emailCode) => {
      // Send the code.
    },
    totp: {
      issuer: "My app",
      encryptionKey: process.env.TOTP_ENCRYPTION_KEY!
    }
  }
}
```

Leave out the ones you don't want. `sendTwoFactorPhoneCode` adds texts. `totp` is for authenticator apps, and this makes its key:

```bash
openssl rand -base64 32
```

[Generate the tables again](#2-create-the-tables) after adding it, and apply the migration. If `totp` is your only method, also set `sendIdentityVerificationEmailCode` or `sendIdentityVerificationPhoneCode`.

### Turn it on for an account

[Confirm it's them](#confirm-its-them), starting with `start_two_factor_registration`. Then show a QR code:

```ts
const result = await authClient.sendAction("issue_two_factor_registration_totp_key")

if (result.ok) {
  setQRCode(result.values.totpKeyURI)
  setManualKey(result.values.totpKey)
}
```

Check a code from their app:

```ts
const result = await authClient.sendAction("verify_two_factor_registration_totp", { totp })

if (result.ok && result.values.recoveryCodes) {
  setRecoveryCodes(result.values.recoveryCodes)
}
```

Show the recovery codes once and ask people to save them. For emails and texts, use `issue_` and `verify_two_factor_registration_email_code` or `_phone_code`. Do the same again to add another method. The others stay, and an email address or phone number is never added by itself.

`auth.getUser(userId)` returns `twoFactorEnabled`, and `auth.getUserTwoFactorMethods(userId)` returns what is set up, such as `["totp", "email_code"]`. To remove one, pass it to `start_two_factor_deletion` as `twoFactorMethod`, then use `confirm_two_factor_deletion` with `twoFactorDeletionSessionId`. That's the `id` of the `twoFactorDeletionSession` that `auth.validateRequestTwoFactorDeletionSessionToken(request)` returns. Removing the last one turns two-step verification off.

### Sign in with two steps

A correct password now returns `two_factor_required`, and nobody is signed in yet:

```ts
const result = await authClient.sendAction("sign_in", { emailAddress, password })

if (!result.ok && result.errorCode === "two_factor_required") {
  window.location.href = "/verify-two-factor"
}
```

On that page, `auth.validateRequestTwoFactorVerificationSessionToken(request)` returns `twoFactorVerificationSession.twoFactorMethods`, the ones this person can choose from. Show the first one and offer the others under "Try another way". Then send the code:

```ts
await authClient.sendAction("verify_two_factor_verification_totp", { totp })
```

Resetting a password works the same way after its code, but the email address or phone number that got it doesn't count again. If it gets the codes of their only method, the reset code is enough. [The guide](https://authts.dev/docs/sign-in/two-factor) has the page and the other methods.

### Remember a device

With `allowRememberDevice: true` in `twoFactor`, people can skip the second step in one browser for 30 days. Add a checkbox next to the code:

```ts
await authClient.sendAction("verify_two_factor_verification_totp", { totp, rememberDevice: true })
```

They still need their password, and signing in again doesn't extend the 30 days. Signing out keeps the device remembered. To forget it too:

```ts
await authClient.sendAction("sign_out", { forgetDevice: true })
```

Leave it off if your app needs a fresh second step at every sign-in with a password. [The guide](https://authts.dev/docs/account/two-factor#remember-a-device) covers what else forgets a device.

### If they can't get a code

A recovery code works once in its place, and two-step verification stays on:

```ts
await authClient.sendAction("verify_two_factor_verification_recovery_code", { recoveryCode })
```

### Turning it off later

With `enabled: false` in `twoFactor`, nobody new can set it up, and people who use it still need their second step. Before you remove `twoFactor`, follow [these steps](https://authts.dev/docs/database#stop-using-two-step-verification). Otherwise the server refuses every action while someone still uses it.

[The guide](https://authts.dev/docs/account/two-factor) also covers what needs both steps and how to change the key.

## Devices

`auth.getUserSessions(userId)` returns where someone is signed in, last used first. Call it on the server with the user ID of the signed-in session:

```ts
const { session } = await auth.validateRequestSessionToken(getRequest())
const sessions = await auth.getUserSessions(session.userId)

return sessions.map((userSession) => ({
  ...userSession,
  current: userSession.id === session.id
}))
```

Each one is a sign-in in one browser, so a laptop with two browsers has two. It has an `id`, `createdAt`, `updatedAt`, `expiresAt`, `ipAddress`, `ipCountry` and `userAgent`. The last three can be null.

A session ends after 7 days without use. While it's used, it's extended at most once an hour. [You can change both](#change-how-long-sessions-last). `updatedAt` is when it was last extended, so it's only roughly when they were last active. The IP address, country and browser are recorded when they sign in and each time the session is extended.

The country needs a header from your host. On Cloudflare, turn on **IP Geolocation** under **Network** and set this:

```ts
clientIPCountryHeader: "CF-IPCountry"
```

This adds an `ip_country` column to `session`, so [create the tables](#2-create-the-tables) again when you add or remove it.

Only set headers that your proxy always sets or removes itself, or visitors can send their own. Browsers can send any `userAgent`, and a VPN changes the country, so use these to help people recognize a device and not to decide who gets in. They can be personal data, so mention them in your privacy policy. They're deleted with the session.

### Change how long sessions last

```ts
session: {
  expiresIn: 60 * 60 * 24 * 30,
  updateAge: 60 * 60 * 24
}
```

Both are in seconds. `expiresIn` is how long a session lasts from when it's created or extended, 7 days by default. `updateAge` is how long to wait before extending it again, an hour by default. If `expiresIn` is under 2 hours and you leave out `updateAge`, it's half of `expiresIn`. [The guide](https://authts.dev/docs/sessions#change-how-long-sessions-last) covers the limits, and what happens to sessions that already exist.

Someone who keeps using your app stays signed in. To make everyone sign in again after a fixed time, set `maxAge`, which is counted from when the session was created. It can't be shorter than `expiresIn`. There is no limit by default:

```ts
session: {
  maxAge: 60 * 60 * 24 * 90
}
```

### Session JWTs

Each check of who is signed in reads the database. For an endpoint that is called all the time, turn on JWTs, which are signed and last 5 minutes, or your `expirationTime`, such as `15m`. Create the secret with `openssl rand -base64 32`:

```ts
jwt: {
  key: process.env.JWT_SECRET_KEY!
}
```

This reads the database once, saves a JWT in an `HttpOnly` cookie, and then only reads the cookies until it ends. It needs `setCookie`:

```ts
const { userId } = await auth.validateRequestSessionJWT(request)
```

With `enabled: false`, it reads the database every time instead, and `key` can be left out. Signing out takes effect right away in that browser. If the session is ended from somewhere else, this keeps passing until the JWT ends, so use `validateRequestSessionToken` for anything sensitive.

`auth.createSessionJWT(session, { audience, claims })` returns a JWT for another service, with the IDs and times of the session from `validateRequestSessionToken` in it. Set `issuer` in the `jwt` option to your app's public address first. The `jwt` option has the defaults of every option, and each call can replace them, even the `key`. `auth.validateSessionJWT(jwt, { audience })` checks it and returns the session, also in your other apps if they have the same `HS256` secret. With `algorithm: "ES256"`, `"EdDSA"` or `"RS256"` and a private key, any service can check it with the public key in `/api/auth/jwks.json`, such as Supabase or the Neon Data API. `auth.getJWKS()` returns the same keys, to host them somewhere else. [The guide](https://authts.dev/docs/sessions/jwt) has the setup for both.

### Remember me

People stay signed in after they close the browser. To let them choose, add a checkbox to your form and pass it as `rememberMe`:

```ts
await authClient.sendAction("sign_in", { emailAddress, password, rememberMe: false })
```

With `false`, the browser usually deletes the cookie when it closes. `start_email_code_signin`, `start_phone_code_signin`, `start_oauth_signin` and `verify_passkey_signin_webauthn_signature` take it too. So do `start_signup`, `start_password_reset` and `start_account_recovery`, which sign people in when they finish.

Browsers can bring these cookies back when they restore tabs, so people on a shared computer should still sign out. The session on the server lasts as long as any other. [The guide](https://authts.dev/docs/sign-in/remember-me) has the details.

### Cookie names

On HTTPS, the names of the cookies start with `__Host-`, or with `__Secure-` if you share them between [subdomains](#subdomains) with `cookies.domain`. On HTTP, nothing is added.

If several apps run on one host, give each one its own `prefix`:

```ts
cookies: {
  prefix: "myapp"
}
```

The signed-in cookie is then `__Host-myapp.session_token` on HTTPS. Changing `prefix` or `domain`, or updating from a version without `__Host-` and `__Secure-`, can mean that people have to sign in again. It doesn't delete their old sessions. [The guide](https://authts.dev/docs/sessions#cookie-names) shows how the names are formed.

### Sign out other devices

Three IDs are used along the way:

| ID                         | What it is                              | Where you get it                                                              |
| -------------------------- | --------------------------------------- | ----------------------------------------------------------------------------- |
| `sessionId`                | The session to sign out                 | The `id` of a session from `getUserSessions`                                  |
| `targetSessionId`          | The same ID, saved when the flow starts | `sessionDeletionSession` on the confirmation page. Null for all other devices |
| `sessionDeletionSessionId` | This request to sign out                | The `id` of `sessionDeletionSession`                                          |

**1. Start.** The page loads the sessions as shown above. Its button sends the `id` of the session to sign out as `sessionId`:

`src/routes/account.tsx`

```tsx
const sessions = Route.useLoaderData()

async function signOutDevice(sessionId: string) {
  const result = await authClient.sendAction("start_session_deletion", { sessionId })

  if (result.ok) {
    window.location.href = "/verify-identity"
  }
}

return sessions.map(({ id, userAgent, current }) => (
  <p key={id}>
    {userAgent}
    {current ? " (this device)" : <button onClick={() => signOutDevice(id)}>Sign out</button>}
  </p>
))
```

To sign out all of them except the current one, send this instead:

```ts
await authClient.sendAction("start_session_deletion", { allOtherDevices: true })
```

**2. Confirm it's them,** so someone with a stolen session can't sign the owner out. `/verify-identity` is your page for that, and [any method](#confirm-its-them) works. With passwords on, their password works too:

```ts
await authClient.sendAction("verify_session_deletion_user_password", { password })
```

**3. Ask if they're sure.** Then send them to a page that shows what they chose. It loads `sessionDeletionSession`, finds the session with `targetSessionId`, and passes on the `id` as `sessionDeletionSessionId`:

`src/routes/sign-out-device.tsx`

```tsx
import { InvalidSessionDeletionSessionTokenError, InvalidSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"

const loadChoice = createServerFn().handler(async () => {
  try {
    const { session } = await auth.validateRequestSessionToken(getRequest())

    const { sessionDeletionSession } =
      await auth.validateRequestSessionDeletionSessionToken(getRequest())

    if (!sessionDeletionSession.identityVerified) {
      throw redirect({ href: "/verify-identity" })
    }

    const sessions = await auth.getUserSessions(session.userId)

    const targetSession = sessions.find(({ id }) => id === sessionDeletionSession.targetSessionId)

    return {
      sessionDeletionSessionId: sessionDeletionSession.id,
      allOtherDevices: sessionDeletionSession.allOtherDevices,
      userAgent: targetSession?.userAgent ?? "Unknown device"
    }
  } catch (error) {
    if (
      error instanceof InvalidSessionTokenError ||
      error instanceof InvalidSessionDeletionSessionTokenError
    ) {
      throw redirect({ href: "/account" })
    }

    throw error
  }
})

export const Route = createFileRoute("/sign-out-device")({
  loader: () => loadChoice(),
  component: SignOutDevicePage
})

function SignOutDevicePage() {
  const { sessionDeletionSessionId, allOtherDevices, userAgent } = Route.useLoaderData()

  async function confirm() {
    const result = await authClient.sendAction("confirm_session_deletion", {
      sessionDeletionSessionId
    })

    if (!result.ok && result.errorCode === "conflict") {
      window.location.reload()
      return
    }

    window.location.href = "/account"
  }

  return (
    <>
      <h1>Sign out {allOtherDevices ? "all other devices" : userAgent}?</h1>
      <button onClick={confirm}>Sign out</button>
    </>
  )
}
```

If they chose something else in another tab since, confirming returns `conflict` and signs nothing out. Loading the page again shows the new choice.

`cancel_session_deletion` takes the same `sessionDeletionSessionId` and stops it. For the current device use `sign_out`, and for every device `sign_out_all_devices`. Neither needs a confirmation.

### Sign someone out from your server

`sign_out_all_devices` lets users sign themselves out everywhere. To end someone's sessions yourself, for example when an admin suspends them or they report a stolen account, call this on the server:

```ts
await auth.deleteUserSessions(userId)
```

It doesn't check who is calling, so check first that they're allowed to. It also ends the user's unfinished account changes. The user can still sign in again. To keep them out, [suspend them](#restrict-sign-in) first.

To sign out every user, for example after a secret has leaked, call this instead:

```ts
await auth.deleteAllSessions()
```

It doesn't check who is calling either. It also ends everyone's unfinished account changes and forgets their [remembered devices](#remember-a-device). The accounts stay. [The guide](https://authts.dev/docs/sessions/everywhere#from-your-server) covers both.

## Switch between accounts

People can stay signed in to up to five accounts in one browser:

```ts
session: {
  accountSwitching: true
}
```

It's off by default and adds no tables. Signing in now adds an account instead of replacing the current one. On the server, `auth.getDeviceSessions(request)` returns the accounts in this browser, the active one first. Show them with a button for each:

```ts
const result = await authClient.sendAction("switch_account", { sessionId })
if (result.ok) window.location.assign("/account")
```

To add an account, link to your sign-in page. `sign_out` signs out the active account, or another one if you pass its `sessionId`. `sign_out_all_accounts` signs out all of them in this browser.

[The guide](https://authts.dev/docs/sessions/account-switching) covers other open tabs, shared computers and turning it off again.

## Confirm your own actions

Ask people to confirm it's them before something your own app does, such as exporting data or deleting a project. List the names in `src/lib/auth.ts`:

```ts
applicationActions: ["export_data", "delete_project"]
```

**1. Start it on your server,** in a `POST` request, then send them to the page where they [confirm it's them](#confirm-its-them):

```ts
const { operationId } = await auth.startApplicationAction(request, { action: "export_data" })
```

Every start gets a new `operationId`. If you need to remember more, such as which project to delete, save it on your server first and pass its ID:

```ts
await auth.startApplicationAction(request, {
  action: "delete_project",
  operationId: projectDeletion.id
})
```

**2. Ask if they're sure.** Your page gets the ID from `auth.validateRequestApplicationActionSessionToken(request)` and shows what will happen. To cancel, send `cancel_application_action` with the `operationId`. To confirm with a password, send `verify_application_action_user_password` with the `operationId` and `password`.

**3. Finish it on your server,** in a `POST` request with the ID the page showed, right before you do the work:

```ts
await auth.completeApplicationAction(request, { action: "export_data", operationId })
```

This throws unless they confirmed this one in the last hour, in the same session, and it works once. It doesn't check that they may do it, such as whether the project is theirs, so check that yourself, both times. If your work fails afterwards, they have to start again.

Without `setCookie`, add the returned `headers` to your response. [The guide](https://authts.dev/docs/account/application-actions) has complete examples.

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

Import it in `src/lib/auth.ts`, then add the emails below to `createAuth`. The ones with a code are required. The others are optional, and aren't sent if you leave them out. Put each one in the option shown here. In another option it does nothing.

### Email addresses

You need these with `password` or `signinCode`, unless you only use [phone numbers](#only-phone-numbers). People who have no email address get no emails.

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
  },
  sendEmailAddressRemovedNotificationEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "Your email address was removed from your account",
      `This email address is no longer tied to your account.`
    )
  },
  sendRecoveryCodesGeneratedNotificationEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "New recovery codes were generated for your account",
      `New recovery codes were generated for your account, and the old ones no longer work. If you did not make this change, please secure your account by signing in to your account immediately.`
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
  },
  sendPasswordRemovedEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "Your account password was recently removed",
      `The password was removed from your account. If you did not make this change, please secure your account by signing in to your account immediately.`
    )
  }
}
```

The codes and notices for [two-step verification](#two-step-verification) are in [the guide](https://authts.dev/docs/production/delivery#two-step-verification).

After someone changes or resets their password, ask if they want to sign out everywhere, in case someone else knows the old one:

```ts
if (confirm("Do you want to sign out of all devices?")) {
  await authClient.sendAction("sign_out_all_devices")
}
```

By default, a password needs 10 to 100 UTF-16 code units (most emoji count as two), can't start or end with a space, and is checked against Have I Been Pwned. To refuse more, such as passwords with someone's username in them, add `validate` and return `false`:

```ts
password: {
  sendPasswordResetEmailCodeEmail,
  validate: ({ password, username }) =>
    username === null || !password.toLowerCase().includes(username.toLowerCase())
}
```

They then get `weak_password`. [The guide](https://authts.dev/docs/options#password-validation) lists everything it receives.

### Passkeys

If you've set `emailAddress`, passkeys also need `sendIdentityVerificationEmailCode` in it, from [Email codes](#email-codes).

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

If you let people [allow only passkeys](#allow-only-passkeys), you can also set these:

```ts
passkey: {
  allowPasskeyOnly: true,
  sendPasskeyOnlyUpdatedNotificationEmail: async (emailAddress, passkeyOnly) => {
    await sendEmail(
      emailAddress,
      `Passkey-only sign-in was turned ${passkeyOnly ? "on" : "off"} for your account`,
      `If you did not make this change, please secure your account by signing in to your account immediately.`
    )
  },
  sendAccountRecoveredNotificationEmail: async (emailAddress) => {
    await sendEmail(
      emailAddress,
      "Your account was recovered with a recovery code",
      `A recovery code was used to replace the passkeys of your account, and all devices were signed out. If this wasn't you, please contact us immediately.`
    )
  }
}
```

Your page creates the passkey in the browser using the `passkeyRegistrationChallenge` from the signup, passkey registration or account recovery session, and sends both `webauthnAuthenticatorData` (`response.getAuthenticatorData()`) and `webauthnClientDataJSON` (`response.clientDataJSON`) back to the server. If the user has no email address, use their phone number or name instead:

```ts
const credential = await navigator.credentials.create({
  publicKey: {
    challenge: passkeyRegistrationChallenge,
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

If you've set `emailAddress`, `oauth` also needs `sendIdentityVerificationEmailCode` in it, from [Email codes](#email-codes). These two are optional, and go there too:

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

| Option                  | Default                          | What it does                                                                                                                                                                                 |
| ----------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database`              | Required                         | Your Drizzle database, as `{ db }`.                                                                                                                                                          |
| `basePath`              | `/api/auth`                      | Where the auth route lives. Set the same value in `createAuthClient`.                                                                                                                        |
| `origin`                | From the request                 | Static public origin (such as `"https://example.com"`) used for OAuth callbacks, `Secure` cookies and fallback origin instead of `Host` / `X-Forwarded-Proto`.                               |
| `trustedOrigins`        | `[]`                             | The addresses of other apps that can call this auth server.                                                                                                                                  |
| `setCookie`             | None                             | Your framework's function for setting a cookie. Renews the session cookie.                                                                                                                   |
| `cookies`               | This host, no prefix of your own | The names of the cookies, as `{ prefix, domain }`. See [Cookie names](#cookie-names).                                                                                                        |
| `allowSignup`           | `true`                           | Who can create an account. See [Restrict sign-up](#restrict-sign-up).                                                                                                                        |
| `session`               | 7 days, extended hourly          | [How long sessions last](#change-how-long-sessions-last), as `{ expiresIn, updateAge, maxAge }` in seconds. `accountSwitching: true` turns on [account switching](#switch-between-accounts). |
| `jwt`                   | None                             | Turns on [session JWTs](#session-jwts), to check who is signed in without the database and connect other services.                                                                           |
| `password.validate`     | None                             | Your own [password check](#passwords).                                                                                                                                                       |
| `applicationActions`    | None                             | Your own actions that need an identity check. See [Confirm your own actions](#confirm-your-own-actions).                                                                                     |
| `rateLimit`             | `"database"`                     | Where attempts are counted. See [Rate limits](#rate-limits).                                                                                                                                 |
| `clientIPAddressHeader` | `X-Real-IP`                      | The header with the visitor's IP address, such as `CF-Connecting-IP` on Cloudflare.                                                                                                          |
| `clientIPCountryHeader` | None                             | The header with the visitor's country, such as `CF-IPCountry` on Cloudflare. Adds a column. See [Devices](#devices).                                                                         |
| `username`              | Off                              | Pass `{}` to turn on [usernames](#usernames).                                                                                                                                                |
| `logs`                  | Errors and cleanup runs          | Which events are logged.                                                                                                                                                                     |

`createAuthClient` takes `basePath`, `baseURL` and `fetch`. `baseURL` is the auth server's URL and defaults to the current site. Pass your own `fetch` to add headers, a timeout or logging. It also takes `getSessionId`, for [account switching](#switch-between-accounts).

Every result has a `requestId`, whether `ok` is true or false. The server logs it with unexpected errors, so include it when you report one. To log every result, set `logs: { actionResult: true }`.

When an action is turned off, doesn't exist or gets the wrong values, the browser only gets an empty `400`. During development, with `NODE_ENV` set to `development`, the terminal says why an action was refused, such as `sign_in was refused because password isn't turned on`. Set `logs: { actionResult: false }` to turn that off.

## Table and column names

Names are singular and in snake_case by default, such as `recovery_code` and `email_address`. Two options change that:

```ts
export const auth = createAuth({
  database: { db, plural: true, camelCase: true }
  // your other settings
})
```

| Options     | Table            | Column          |
| ----------- | ---------------- | --------------- |
| Neither     | `recovery_code`  | `email_address` |
| `plural`    | `recovery_codes` | `email_address` |
| `camelCase` | `recoveryCode`   | `emailAddress`  |
| Both        | `recoveryCodes`  | `emailAddress`  |

Choose these before you have users. drizzle-kit would replace tables with other names by new, empty ones, so `generate` refuses to change them later.

## Restrict sign-up

Anyone can sign up by default. To close sign-up, set `allowSignup: false`. To choose who can sign up, pass a function that returns `true` or `false`. It can be async:

```ts
allowSignup: ({ emailAddress }) => emailAddress?.endsWith("@example.com") ?? false
```

It gets `emailAddress`, `phoneNumber`, `provider` and `providerUserId`, and the ones that don't apply are `null`. It also gets the [`request`](#run-your-own-code). When someone signs up with an email address or phone number, the function runs before they verify it and again before the account is created. With OAuth, it runs once, only for new accounts, and `emailAddress` is `null` unless the provider has verified it. Only read data in the function, because it can run several times.

Someone who isn't allowed gets the error `signup_not_allowed`. If your function throws, nobody gets an account.

People who already have an account aren't affected, and can change their email address to any other. [The guide](https://authts.dev/docs/sign-up/restrict) has examples for invitations, a waitlist, one provider and phone numbers.

## Restrict sign-in

Everyone with an account can sign in by default. To suspend someone, save it in your own table and check it in `allowSignin`:

```ts
allowSignin: async ({ userId }) => !(await isSuspended(userId))
```

Then sign them out everywhere:

```ts
await suspendUser(userId)
await auth.deleteUserSessions(userId)
```

The function covers every way to sign in, including password resets, account recovery and [switching accounts](#switch-between-accounts). It runs after someone has shown it's their account, and can run several times, so only read data in it. It isn't asked again while they're signed in, so check `isSuspended` in your app too.

Someone who isn't allowed gets the error `signin_not_allowed`. If your function throws, nobody signs in.

`allowSignin: false` closes sign-in for everyone. New people can still sign up, unless you also set `allowSignup: false`.

## Run your own code

These functions run after someone signs up, signs in to an existing account, or deletes their account. All of them are optional:

```ts
onSignup: async ({ userId, emailAddress, phoneNumber }) => {
  await createDefaultWorkspace(userId)

  if (emailAddress) {
    await sendWelcomeEmail(emailAddress)
  }
},
onSignin: async ({ userId, sessionId, clientIPAddress }) => {
  await recordSignin(userId, sessionId, clientIPAddress)
},
onAccountDeleted: async ({ userId }) => {
  await enqueueAccountCleanup(userId)
}
```

They also get `request`, and so do `allowSignup` and `allowSignin`. Use it to read a header, such as `request.headers.get("User-Agent")`. Its body has already been read.

A sign-up never calls `onSignin`. A password reset and account recovery do, because they sign people in. With two-step verification, it runs after the second step.

If one throws, the error is logged and the person still gets their account, session or deletion. It isn't tried again, and it may not run if your server stops. The response waits for it, so put slow work in a queue. [The guide](https://authts.dev/docs/callbacks) has the details.

## Rate limits

auth.ts limits password attempts, code attempts, emails and texts. It counts them in your database, so every running copy of your app shares the same count.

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

The key is the name of the limit and who it is for, such as `userPasswordAuthenticationRateLimit:<user id>`. Allow 5 attempts, and start again once there were none for 5 minutes. An attempt that is refused doesn't count as one. These keys are different:

| Key starts with                                      | Allow | Start again after |
| ---------------------------------------------------- | ----- | ----------------- |
| `unverifiedPhoneNumberMessageRateLimit`              | 3     | 60 minutes        |
| `phoneNumberVerificationRateLimit`                   | 3     | 60 minutes        |
| `userPhoneCodeVerificationAuthenticationRateLimit`   | 3     | 60 minutes        |
| `userPasswordResetPhoneCodeVerificationRateLimit`    | 3     | 60 minutes        |
| `phoneMessageIntervalRateLimit`                      | 1     | 30 seconds        |
| `userPhoneMessageIntervalRateLimit`                  | 1     | 30 seconds        |
| `phoneMessageClientIPAddressRateLimit`               | 6     | 45 minutes        |
| `passkeySigninClientIPAddressRateLimit`              | 20    | 5 minutes         |
| `oauthSigninClientIPAddressRateLimit`                | 20    | 5 minutes         |
| `userTwoFactorPhoneMessageIntervalRateLimit`         | 1     | 30 seconds        |
| `userTwoFactorCodeVerificationRateLimit`             | 3     | 60 minutes        |
| `userTwoFactorRegistrationCodeVerificationRateLimit` | 3     | 60 minutes        |

`unverifiedEmailAddressEmailRateLimit` is for codes sent to a new email address, and gives back one at a time. Allow 5, then 1 more every 30 minutes, and never more than 5 at once.

The 6-digit verification code limits — `phoneNumberVerificationRateLimit`, `userPhoneCodeVerificationAuthenticationRateLimit`, `userPasswordResetPhoneCodeVerificationRateLimit`, `userTwoFactorCodeVerificationRateLimit` and `userTwoFactorRegistrationCodeVerificationRateLimit` — cover texted codes and authenticator apps. With the built-in limits, a correct code resets them. Eight-character email codes (including `userTwoFactorEmailCodeVerificationRateLimit` and `userTwoFactorRegistrationEmailCodeVerificationRateLimit`) use the default 5 attempts and 5-minute window.

With the built-in limits, a text refused by the number's own limits doesn't count for the IP address. With your own function, it does. A text that your provider fails to send always counts.

IPv6 addresses are counted by network, so the key ends in something like `2001:db8:1:2::/64`. Otherwise one person could switch between the addresses on their network and never reach the limit.

To turn off every limit, such as in automated tests, set `rateLimit: false`. Don't do this on a live site: the limits stop people from guessing passwords and codes.

## Without Drizzle

`createAuthDatabase` takes two functions that run SQL. This one uses Cloudflare D1:

```ts
import { createAuthDatabase } from "@auth-ts/auth"
import { env } from "cloudflare:workers"

export const authDatabase = createAuthDatabase({
  query: (statement, params) =>
    env.DB.prepare(statement)
      .bind(...params)
      .raw(),
  async transaction(statements) {
    const results = await env.DB.batch(
      statements.map(({ statement, params }) => env.DB.prepare(statement).bind(...params))
    )

    return results.map(({ results }) => results.map((row) => Object.values(row as object)))
  }
})
```

Pass it to `createAuth` as `database: authDatabase`. It also takes `plural`, `camelCase` and `dialect`, which is `"sqlite"` unless you set it to `"postgresql"`. On Postgres, run `transaction` with repeatable read isolation, so a one-time code can't be used twice at the same moment. Postgres then sometimes refuses a transaction with the error code `40001` or `40P01`. Throw that error as it is, and auth.ts tries again.

To get the tables as SQL:

```bash
npx @auth-ts/auth generate --sql --output migrations/0001_auth.sql
```

It writes every table each time, so add new ones to a later migration yourself.

`database` also takes your own `DatabaseAdapter`, for a database without SQL. [The guide](https://authts.dev/docs/database#without-sql) says what it has to do.

## Several apps, one set of accounts

Give every app the same database and its own `/api/auth` route, as in [step 1](#1-create-the-auth-server). Accounts are shared, and it works on any domain. People sign in to each app separately, and a passkey only works on the domain it was created on.

### Subdomains

To sign in once for every subdomain, set `cookies.domain` to the domain they share:

```ts
export const auth = createAuth({
  cookies: { domain: "example.com" }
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

You can also set a static `origin: "https://example.com"` in `createAuth` so OAuth callbacks, `Secure` cookies and the fallback origin don't depend on `Host` or `X-Forwarded-Proto` (requests from a `trustedOrigins` caller still use that caller's origin for WebAuthn and relative redirects).

## Cloudflare Workers

Use the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/) in production if people use passwords or codes. Each password or code is hashed with Argon2id when it's set, sent or checked. That took about 17 ms in the Workers runtime on a fast desktop, and [Workers Free](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) allows 10 ms of CPU time per request. Going over it now and then works, but Cloudflare stops a Worker that does it consistently.

## Native apps and games

Send requests with the platform's native HTTP client, such as `URLSession` in Swift or `CapacitorHttp` in Capacitor. It keeps the session cookie and sends it with each request. In Electron, use `net.fetch` in the main process. A web view's own `fetch` won't keep the cookie.

Add the header `Sec-Fetch-Site: same-origin` to each request. Browsers send it themselves, and the server answers 403 without it. In Swift:

```swift
var request = URLRequest(url: URL(string: "https://example.com/api/auth/action")!)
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
