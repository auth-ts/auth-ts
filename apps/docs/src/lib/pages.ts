import webauthn from "../generated/webauthn.json"

// The pages for a first sign-in, with only what the selected setup has. The ones for email codes are
// also in the guide, and the tests run the others in a real app.

export type Provider = "google" | "github"

export const providerNames: Record<Provider, string> = { google: "Google", github: "GitHub" }

export interface PageOptions {
  // What people can have on their account, also if only passwords need it.
  email: boolean
  phone: boolean
  emailCode: boolean
  phoneCode: boolean
  password: boolean
  username: boolean
  passkey: boolean
  providers: Provider[]
  twoFactor: { totp: boolean; email: boolean; phone: boolean } | null
  allowSignup: boolean
  accountSwitching: boolean
}

// Leaves out the parts that are off.
const join = (separator: string, ...parts: (string | false | null)[]) =>
  parts.filter((part) => typeof part === "string").join(separator)

const lines = (...parts: (string | false | null)[]) => join("\n", ...parts)
const blocks = (...parts: (string | false | null)[]) => join("\n\n", ...parts)

const indent = (spaces: number, source: string) => source.replace(/^(?=.)/gm, " ".repeat(spaces))

// The same form is at other indentations in other pages, where its first line can be too long.
const wrapActions = (source: string) =>
  source.replace(
    /^( *)(const \w+ = await authClient\.sendAction\()("\w+"), \{\n([^]*?)\n\1\}\)$/gm,
    (call, space: string, start: string, action: string, values: string) =>
      `${space}${start}${action}, {`.length <= 100
        ? call
        : `${space}${start}
${space}  ${action},
${space}  {
${indent(2, values)}
${space}  }
${space})`
  )

export const runActionFile = `import { AuthRequestError } from "@auth-ts/auth/client"

export async function runAction(
  task: () => Promise<string | void>,
  unconfirmedMessage = "We couldn't confirm that this worked. Reload the page and check before you try again."
) {
  try {
    const message = await task()
    if (message) alert(message)
  } catch (error) {
    console.error(error)

    alert(
      error instanceof AuthRequestError && error.status === 429
        ? "Too many requests. Wait a moment and try again."
        : unconfirmedMessage
    )
  }
}`

export const fieldFormFile = `import type { ComponentProps } from "react"
import { runAction } from "./run-action"

interface FieldFormProps extends Omit<ComponentProps<"input">, "onSubmit"> {
  label: string
  button: string
  /** Gets what was typed. Returns a message if it didn't work. */
  onSubmit: (value: string) => Promise<string | void>
}

export function FieldForm({ label, button, onSubmit, ...input }: FieldFormProps) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const value = String(new FormData(event.currentTarget).get("value"))
        void runAction(() => onSubmit(value))
      }}
    >
      <label>
        {label} <input {...input} name="value" required />
      </label>
      <button>{button}</button>
    </form>
  )
}`

export const sessionFile = `import { InvalidSessionTokenError } from "@auth-ts/auth"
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
}`

const emailField = `type="email"
autoComplete="email"`

const phoneField = `type="tel"
autoComplete="tel"
placeholder="+14155550123"`

const codeField = `autoComplete="one-time-code"`
const withoutPunctuation = String.raw`.replace(/[\s().-]/g, "")`
const withoutSeparators = String.raw`.replace(/[\s-]/g, "")`

// Every form with one field looks like this.
function form({
  key,
  label,
  button,
  field,
  value,
  body
}: {
  key: string
  label: string
  button: string
  field: string
  value: string
  body: string
}): string {
  return `<FieldForm
  key="${key}"
  label="${label}"
  button="${button}"
${indent(2, field)}
  onSubmit={async (${value}) => {
${indent(4, body)}
  }}
/>`
}

function createSignUpPage({ email, phone, password }: PageOptions): string {
  const both = email && phone

  const start = (byPhone: boolean) =>
    form({
      key: byPhone ? "phone" : "email",
      label: byPhone ? "Phone number, with its country code" : "Email address",
      button: both ? (byPhone ? "Send a text" : "Send an email") : "Continue",
      field: byPhone ? phoneField : emailField,
      value: byPhone ? "value" : "emailAddress",
      body: lines(
        byPhone && `const phoneNumber = value${withoutPunctuation}`,
        `const result = await authClient.sendAction("start_signup", { ${byPhone ? "phoneNumber" : "emailAddress"} })`,
        "if (!result.ok) return result.errorCode",
        "",
        both && `setByPhone(${byPhone})`,
        "setSignupSessionId(result.values.signupSessionId)"
      )
    })

  const verify = (byPhone: boolean) => {
    const contact = byPhone ? "phone_number" : "email_address"

    return form({
      key: byPhone ? "phone-code" : "email-code",
      label: byPhone ? "The 6 digits we sent by text" : "The 8 digits we sent by email",
      button: password ? "Continue" : "Create account",
      field: `inputMode="numeric"\n${codeField}`,
      value: "code",
      body: blocks(
        `const verifyResult = await authClient.sendAction(
  "verify_signup_${contact}_verification_code",
  { signupSessionId, verificationCode: code${withoutSeparators} }
)`,
        lines(
          !password &&
            "// If only the last step failed before, this is already verified. Go on with that step.",
          `if (!verifyResult.ok && verifyResult.errorCode !== "${contact}_already_verified") {
  return verifyResult.errorCode
}`
        ),
        password
          ? "setVerified(true)"
          : blocks(
              `const result = await authClient.sendAction("complete_code_signup", {
  signupSessionId
})`,
              "if (!result.ok) return result.errorCode",
              'window.location.href = "/account"'
            )
      )
    })
  }

  const step = (title: string, content: string) => `return (
  <>
    <h1>${title}</h1>
${indent(4, content)}
  </>
)`

  const signInLink = `<p>
  Have an account? <a href="/sign-in">Sign in</a>
</p>`

  const setPassword = form({
    key: "password",
    label: "Password, with at least 10 characters",
    button: "Create account",
    field: `type="password"\nautoComplete="new-password"`,
    value: "password",
    body: lines(
      `const result = await authClient.sendAction("set_signup_password", {
  signupSessionId,
  password
})`,
      "",
      "if (!result.ok) return result.errorCode",
      "",
      'window.location.href = "/account"'
    )
  })

  const first = lines(email && start(false), phone && start(true), signInLink)
  const verifyEmail = step("Verify your email address", verify(false))
  const verifyPhone = step("Verify your phone number", verify(true))

  return `import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { authClient } from "../lib/auth-client"
import { FieldForm } from "../lib/field-form"

export const Route = createFileRoute("/sign-up")({ component: SignUpPage })

function SignUpPage() {
${indent(
  2,
  blocks(
    lines(
      "const [signupSessionId, setSignupSessionId] = useState<string>()",
      both && "const [byPhone, setByPhone] = useState(false)",
      password && "const [verified, setVerified] = useState(false)"
    ),
    `if (signupSessionId === undefined) {
${indent(2, step("Create an account", first))}
}`,
    password &&
      `if (verified) {
${indent(2, step("Choose a password", setPassword))}
}`,
    both && `if (byPhone) {\n${indent(2, verifyPhone)}\n}`,
    email ? verifyEmail : verifyPhone
  )
)}
}`
}

const emailCodeForm = `function EmailCodeForm() {
  const [emailCodeSigninSessionId, setEmailCodeSigninSessionId] = useState<string>()

  if (emailCodeSigninSessionId === undefined) {
    return (
      <FieldForm
        key="email"
        label="Email address"
        button="Send a code by email"
        type="email"
        autoComplete="email"
        onSubmit={async (emailAddress) => {
          const result = await authClient.sendAction("start_email_code_signin", { emailAddress })
          if (!result.ok) return result.errorCode

          setEmailCodeSigninSessionId(result.values.emailCodeSigninSessionId)
        }}
      />
    )
  }

  return (
    <FieldForm
      key="email-code"
      label="The 8 letters and digits we sent by email"
      button="Sign in"
      autoComplete="one-time-code"
      onSubmit={async (code) => {
        const result = await authClient.sendAction("verify_email_code_signin_email_code", {
          emailCodeSigninSessionId,
          emailCode: code.replace(/[\\s-]/g, "").toUpperCase()
        })

        if (!result.ok) return result.errorCode

        window.location.href = "/account"
      }}
    />
  )
}`

const phoneCodeForm = `function PhoneCodeForm() {
  const [phoneCodeSigninSessionId, setPhoneCodeSigninSessionId] = useState<string>()

  if (phoneCodeSigninSessionId === undefined) {
    return (
      <FieldForm
        key="phone"
        label="Phone number, with its country code"
        button="Send a code by text"
        type="tel"
        autoComplete="tel"
        placeholder="+14155550123"
        onSubmit={async (value) => {
          const phoneNumber = value.replace(/[\\s().-]/g, "")
          const result = await authClient.sendAction("start_phone_code_signin", { phoneNumber })
          if (!result.ok) return result.errorCode

          setPhoneCodeSigninSessionId(result.values.phoneCodeSigninSessionId)
        }}
      />
    )
  }

  return (
    <FieldForm
      key="phone-code"
      label="The 6 digits we sent by text"
      button="Sign in"
      inputMode="numeric"
      autoComplete="one-time-code"
      onSubmit={async (code) => {
        const result = await authClient.sendAction("verify_phone_code_signin_phone_code", {
          phoneCodeSigninSessionId,
          phoneCode: code.replace(/[\\s-]/g, "")
        })

        if (!result.ok) return result.errorCode

        window.location.href = "/account"
      }}
    />
  )
}`

function createPasswordForm({ email, phone, username, twoFactor }: PageOptions): string {
  const names = [
    ...(email ? ["email address"] : []),
    ...(phone ? ["phone number"] : []),
    ...(username ? ["username"] : [])
  ]

  const last = names.pop()!
  const label = names.length > 0 ? `${names.join(", ")} or ${last}` : last
  const byEmail = "{ emailAddress: identifier }"
  const byPhone = `{ phoneNumber: identifier${withoutPunctuation} }`

  // A username can have only digits, but a phone number here always starts with a plus.
  const values =
    email && phone && username
      ? `identifier.includes("@")
  ? ${byEmail}
  : identifier.startsWith("+")
    ? ${byPhone}
    : { username: identifier }`
      : email && (phone || username)
        ? `identifier.includes("@")
  ? ${byEmail}
  : ${phone ? byPhone : "{ username: identifier }"}`
        : username
          ? `identifier.startsWith("+")
  ? ${byPhone}
  : { username: identifier }`
          : null

  const input = values !== null ? "" : email ? ' type="email"' : ' type="tel"'
  const nameField = `${label[0].toUpperCase() + label.slice(1)} <input name="identifier"${input} autoComplete="username" required />`

  return `function PasswordForm() {
  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const identifier = String(form.get("identifier")).trim()
    const password = String(form.get("password"))

    void runAction(async () => {
${
  values === null
    ? `      const result = await authClient.sendAction("sign_in", {
        ${email ? "emailAddress: identifier" : `phoneNumber: identifier${withoutPunctuation}`},
        password
      })
`
    : `      const values = ${indent(6, values).trimStart()}

      const result = await authClient.sendAction("sign_in", { ...values, password })
`
}
${
  twoFactor === null
    ? ""
    : `      // The password is right, but nobody is signed in yet.
      if (!result.ok && result.errorCode === "two_factor_required") {
        window.location.href = "/verify-two-factor"
        return
      }

`
}      if (!result.ok) return result.errorCode

      window.location.href = "/account"
    })
  }

  return (
    <form onSubmit={signIn}>
      <label>
${
  nameField.length <= 92
    ? "        " + nameField
    : "        " + nameField.replace(" <", '{" "}\n        <')
}
      </label>
      <label>
        Password <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button>Sign in with a password</button>
    </form>
  )
}`
}

const passkeyButton = `function PasskeyButton() {
  function signIn() {
    void runAction(async () => {
      const attempt = await authClient.sendAction("start_passkey_signin")
      if (!attempt.ok) return attempt.errorCode

      const { passkeySigninAttemptId, webauthnChallenge } = attempt.values
      let credential: PublicKeyCredential | null

      try {
        credential = await getPasskeyCredential(webauthnChallenge)
      } catch (error) {
        return getCredentialErrorMessage(error)
      }

      if (credential === null) return

      const values = getAssertionValues(credential)

      const result = await authClient.sendAction("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId,
        ...values,
        // The browser always has it here, because the page didn't ask for certain passkeys.
        webauthnUserHandle: values.webauthnUserHandle!
      })

      if (!result.ok) return result.errorCode

      window.location.href = "/account"
    })
  }

  return (
    <button type="button" onClick={signIn}>
      Sign in with a passkey
    </button>
  )
}`

const list = (providers: Provider[]) => `[${providers.map((name) => `"${name}"`).join(", ")}]`

const getProviderLabels = (providers: Provider[]) =>
  `{ ${providers.map((name) => `${name}: "${providerNames[name]}"`).join(", ")} }`

const createOAuthButtons = (providers: Provider[]) => `const providerNames = ${getProviderLabels(
  providers
)}

function OAuthButtons() {
  function signIn(provider: keyof typeof providerNames) {
    void runAction(async () => {
      const result = await authClient.sendAction("start_oauth_signin", {
        provider,
        // Where people come back to. The provider itself calls /api/auth/callback first.
        redirectURL: "/account",
        errorURL: "/sign-in"
      })

      if (!result.ok) return result.errorCode

      window.location.href = result.values.authorizationURL
    })
  }

  return (${list(providers)} as const).map((provider) => (
    <button key={provider} type="button" onClick={() => signIn(provider)}>
      Continue with {providerNames[provider]}
    </button>
  ))
}`

function createSignInPage(options: PageOptions): string {
  const { emailCode, phoneCode, password, passkey, providers, email, phone } = options
  const oauth = providers.length > 0
  const signup = options.allowSignup && (email || phone)
  const usesState = emailCode || phoneCode

  const sections = [
    ...(emailCode ? ["<EmailCodeForm />"] : []),
    ...(phoneCode ? ["<PhoneCodeForm />"] : []),
    ...(password ? ["<PasswordForm />"] : []),
    ...(passkey ? ["<PasskeyButton />"] : []),
    ...(oauth ? ["<OAuthButtons />"] : [])
  ]

  return blocks(
    lines(
      oauth && 'import type { OAuthCallbackErrorCode } from "@auth-ts/auth"',
      'import { createFileRoute } from "@tanstack/react-router"',
      (password || usesState) &&
        `import { ${join(", ", password && "type FormEvent", usesState && "useState")} } from "react"`,
      'import { authClient } from "../lib/auth-client"',
      usesState && 'import { FieldForm } from "../lib/field-form"',
      (password || passkey || oauth) && 'import { runAction } from "../lib/run-action"',
      passkey &&
        `import {
  getAssertionValues,
  getCredentialErrorMessage,
  getPasskeyCredential
} from "../lib/webauthn"`
    ),
    oauth
      ? `const errorCodes: string[] = [
  "access_denied",
  "invalid_state",
  "unexpected_error",
  "conflict",
  "email_address_already_used",
  "signup_not_allowed",
  "signin_not_allowed",
  "invalid_session_token",
  "session_mismatch",
  "oauth_account_already_used",
  "oauth_account_not_connected",
  "passkey_required",
  "two_factor_required",
  "account_limit_reached"
] satisfies OAuthCallbackErrorCode[]

export const Route = createFileRoute("/sign-in")({
  // The provider sends people back here with an error if it didn't work. Anyone can make a link with
  // another text, so only these are shown.
  validateSearch: (search): { error?: string } =>
    typeof search.error !== "string"
      ? {}
      : { error: errorCodes.includes(search.error) ? search.error : "unexpected_error" },
  component: SignInPage
})`
      : 'export const Route = createFileRoute("/sign-in")({ component: SignInPage })',
    `function SignInPage() {
${oauth ? "  const { error } = Route.useSearch()\n\n" : ""}  return (
    <>
      <h1>Sign in</h1>
${oauth ? '      {error !== undefined && <p role="alert">That didn’t work: {error}</p>}\n' : ""}${indent(
      6,
      lines(
        ...sections,
        signup &&
          `<p>
  No account yet? <a href="/sign-up">Create one</a>
</p>`
      )
    )}
    </>
  )
}`,
    emailCode && emailCodeForm,
    phoneCode && phoneCodeForm,
    password && createPasswordForm(options),
    passkey && passkeyButton,
    oauth && createOAuthButtons(providers)
  )
}

function createAccountPage({ passkey, twoFactor, accountSwitching }: PageOptions): string {
  const fields = [
    "name",
    ...(accountSwitching ? ["sessionId: session.id"] : []),
    ...(twoFactor ? ["twoFactorEnabled: user.twoFactorEnabled"] : []),
    ...(passkey ? ["passkeyCount: await auth.getUserPasskeyCount(user.id)"] : [])
  ]

  const names = [
    "name",
    ...(accountSwitching ? ["sessionId"] : []),
    ...(twoFactor ? ["twoFactorEnabled"] : []),
    ...(passkey ? ["passkeyCount"] : [])
  ]

  return `import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { runAction } from "../lib/run-action"
import { requireSession } from "../lib/session"

const loadAccount = createServerFn().handler(async () => {
  const session = await requireSession()
  const user = await auth.getUser(session.userId)

  // Not every account has an email address, such as one that signed up by phone or with a provider.
  const name =
    user.emailAddress ?? user.phoneNumber ?? user.displayUsername ?? user.name ?? \`user \${user.id}\`

  return ${fields.length === 1 ? "{ name }" : `{\n    ${fields.join(",\n    ")}\n  }`}
})

export const Route = createFileRoute("/account")({
  loader: () => loadAccount(),
  component: AccountPage
})

function AccountPage() {
  const { ${names.join(", ")} } = Route.useLoaderData()

  function signOut() {
    void runAction(async () => {
${
  accountSwitching
    ? `      // The account on this page, also if another tab switched to a different one.
      const result = await authClient.sendAction("sign_out", { sessionId })
`
    : `      const result = await authClient.sendAction("sign_out")
`
}
      // The session may have ended already, such as from another device.
      if (!result.ok && result.errorCode !== "${accountSwitching ? "session_not_found" : "invalid_session_token"}") return result.errorCode

      window.location.href = "/sign-in"
    })
  }

  return (
    <>
      <h1>Signed in as {name}</h1>
${
  passkey
    ? `      <p>
        Passkeys: {passkeyCount}. <a href="/add-passkey">Add a passkey</a>
      </p>
`
    : ""
}${
    twoFactor
      ? `      {twoFactorEnabled ? (
        <p>Two-step verification is on.</p>
      ) : (
        <p>
          Two-step verification is off. <a href="/set-up-two-factor">Set it up</a>
        </p>
      )}
`
      : ""
  }      <button onClick={signOut}>Sign out</button>
    </>
  )
}`
}

// Confirms who it is before a passkey or a second step is added, with what the account has.
function createIdentityCheckFile({ email, phone, providers }: PageOptions): string {
  const oauth = providers.length > 0

  const code = (byPhone: boolean) => {
    const channel = byPhone ? "phone" : "email"

    return `<FieldForm
  key="${channel}"
  label="The ${byPhone ? "6 digits we sent by text" : "8 letters and digits we sent by email"}"
  button="Confirm"${byPhone ? '\n  inputMode="numeric"' : ""}
  autoComplete="one-time-code"
  onSubmit={async (code) => {
    const result = await authClient.sendAction("verify_identity_verification_${channel}_code", {
      identityVerificationSessionId,
      ${channel}Code: code${withoutSeparators}${byPhone ? "" : ".toUpperCase()"}
    })

    if (!result.ok) return result.errorCode

    await onVerified()
  }}
/>`
  }

  const send = (byPhone: boolean) => `  function send${byPhone ? "Text" : "Email"}() {
    void runAction(async () => {
      const result = await authClient.sendAction("issue_identity_verification_${
        byPhone ? "phone" : "email"
      }_code", {
        identityVerificationSessionId
      })

      if (!result.ok) return result.errorCode

      setSent("${byPhone ? "phone" : "email"}")
    })
  }`

  const codes = email || phone

  return blocks(
    lines(
      codes && 'import { useState } from "react"',
      'import { authClient } from "./auth-client"',
      codes && 'import { FieldForm } from "./field-form"',
      'import { runAction } from "./run-action"'
    ),
    `/** What the account can use, from the loader of the page. */
export interface IdentityChecks {
${indent(
  2,
  lines(
    email && "hasEmailAddress: boolean",
    phone && "hasPhoneNumber: boolean",
    oauth && "providers: string[]"
  )
)}
}`,
    oauth && `const providerNames = ${getProviderLabels(providers)}`,
    `export function IdentityCheck({
${indent(
  2,
  join(",\n", "identityVerificationSessionId", "checks", oauth && "returnTo", codes && "onVerified")
)}
}: {
${indent(
  2,
  lines(
    "identityVerificationSessionId: string",
    "checks: IdentityChecks",
    oauth && "/** The path of the page to come back to from a provider. */\nreturnTo: string",
    codes && "onVerified: () => Promise<void>"
  )
)}
}) {
${blocks(
  codes &&
    `  const [sent, setSent] = useState<${join(" | ", email && '"email"', phone && '"phone"')}>()`,
  email && send(false),
  phone && send(true),
  oauth &&
    `  function confirmWith(provider: keyof typeof providerNames) {
    void runAction(async () => {
      const result = await authClient.sendAction(
        "issue_identity_verification_oauth_authorization_url",
        { identityVerificationSessionId, provider, redirectURL: returnTo, errorURL: returnTo }
      )

      if (!result.ok) return result.errorCode

      window.location.href = result.values.authorizationURL
    })
  }`,
  email && `  if (sent === "email") {\n    return (\n${indent(6, code(false))}\n    )\n  }`,
  phone && `  if (sent === "phone") {\n    return (\n${indent(6, code(true))}\n    )\n  }`
)}

  return (
    <>
      <p>First confirm it’s you.</p>
${indent(
  6,
  lines(
    email &&
      `{checks.hasEmailAddress && (
  <button type="button" onClick={sendEmail}>
    Send a code by email
  </button>
)}`,
    phone &&
      `{checks.hasPhoneNumber && (
  <button type="button" onClick={sendText}>
    Send a code by text
  </button>
)}`,
    oauth &&
      `{(${list(providers)} as const)
  .filter((provider) => checks.providers.includes(provider))
  .map((provider) => (
    <button key={provider} type="button" onClick={() => confirmWith(provider)}>
      Continue with {providerNames[provider]}
    </button>
  ))}`
  )
)}
    </>
  )
}`
  )
}

const getChecks = ({ email, phone, providers }: PageOptions) => `checks: {
${indent(
  2,
  join(
    ",\n",
    email && "hasEmailAddress: user.emailAddress !== null",
    phone && "hasPhoneNumber: user.phoneNumber !== null",
    providers.length > 0 && "providers: accounts.map(({ provider }) => provider)"
  )
)}
}`

const loadAccounts = ({ providers }: PageOptions) =>
  providers.length > 0 && "const accounts = await auth.getUserOAuthAccounts(user.id)"

const createCheckElement = ({ email, phone, providers }: PageOptions, path: string) =>
  lines(
    "<IdentityCheck",
    "  identityVerificationSessionId={identityVerificationSessionId}",
    "  checks={checks}",
    providers.length > 0 && `  returnTo="${path}"`,
    (email || phone) && "  onVerified={() => router.invalidate()}",
    "/>"
  )

const showSession = `
  // An old tab can't change an account that another tab switched to.
  useEffect(() => setShownSessionId(sessionId), [sessionId])
`

function createAddPasskeyPage(options: PageOptions): string {
  const { twoFactor, email, phone, accountSwitching } = options

  return `import { InvalidPasskeyRegistrationSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { ${accountSwitching ? "useEffect, " : ""}useState } from "react"
import { auth } from "../lib/auth"
import { authClient${accountSwitching ? ", setShownSessionId" : ""} } from "../lib/auth-client"
import { FieldForm } from "../lib/field-form"
import { IdentityCheck } from "../lib/identity-check"
import { runAction } from "../lib/run-action"
import { requireSession } from "../lib/session"
import { createPasskeyCredential, encodeBase64, getCredentialErrorMessage } from "../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const session = await requireSession()
  const user = await auth.getUser(session.userId)
${loadAccounts(options) ? "  " + loadAccounts(options) + "\n" : ""}
  return {
    label:
      user.emailAddress ?? user.phoneNumber ?? user.displayUsername ?? user.name ?? "My account",
${twoFactor ? "    twoFactorEnabled: user.twoFactorEnabled,\n" : ""}${indent(4, getChecks(options))},
    registration: await loadRegistration(session.id)${accountSwitching ? ",\n    sessionId: session.id" : ""}
  }
})

// What the browser needs to create a passkey, once the person has confirmed it's them.
async function loadRegistration(sessionId: string) {
  try {
    const { passkeyRegistrationSession: registration } =
      await auth.validateRequestPasskeyRegistrationSessionToken(getRequest())

    if (
      registration.sessionId !== sessionId ||
      !registration.identityVerified ||
      registration.passkeyRegistrationChallenge === null ||
      registration.pubKeyCredParams === null
    ) {
      return null
    }

    return {
      id: registration.id,
      challenge: encodeBase64(registration.passkeyRegistrationChallenge),
      pubKeyCredParams: registration.pubKeyCredParams,
      userHandle: registration.webauthnUserHandle,
      created: registration.passkeyWebauthnCredentialId !== null
    }
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) return null
    throw error
  }
}

export const Route = createFileRoute("/add-passkey")({
  loader: () => loadPage(),
  component: AddPasskeyPage
})

function AddPasskeyPage() {
  const { label, ${twoFactor ? "twoFactorEnabled, " : ""}checks, registration${accountSwitching ? ", sessionId" : ""} } = Route.useLoaderData()
  const router = useRouter()
  const [identityVerificationSessionId, setIdentityVerificationSessionId] = useState<string>()
${accountSwitching ? showSession : ""}
  function start() {
    void runAction(async () => {
      const result = await authClient.sendAction("start_passkey_registration")
      if (!result.ok) return result.errorCode

      setIdentityVerificationSessionId(result.values.identityVerificationSessionId)
    })
  }

  function create({
    id,
    challenge,
    pubKeyCredParams,
    userHandle
  }: NonNullable<typeof registration>) {
    void runAction(async () => {
      const ids = await authClient.sendAction("get_webauthn_credential_ids")
      if (!ids.ok) return ids.errorCode

      let credential: PublicKeyCredential

      try {
        credential = await createPasskeyCredential(
          challenge,
          pubKeyCredParams,
          userHandle,
          label,
          ids.values.webauthnCredentialIds
        )
      } catch (error) {
        return getCredentialErrorMessage(error)
      }

      const response = credential.response as AuthenticatorAttestationResponse

      const result = await authClient.sendAction(
        "set_passkey_registration_passkey_webauthn_credential",
        {
          passkeyRegistrationSessionId: id,
          webauthnAuthenticatorData: encodeBase64(response.getAuthenticatorData()),
          webauthnClientDataJSON: encodeBase64(response.clientDataJSON)
        }
      )

      if (!result.ok) return result.errorCode

      await router.invalidate()
    })
  }

  return (
    <>
      <h1>Add a passkey</h1>
      {${
        twoFactor
          ? `twoFactorEnabled ? (
        <p>
          With two-step verification on, this also takes your password and second step. Add that
          with https://authts.dev/docs/account/verify
        </p>
      ) : `
          : ""
      }registration?.created ? (
        <FieldForm
          label="A name for this passkey"
          button="Save"
          defaultValue="My passkey"
          onSubmit={async (passkeyName) => {
            const result = await authClient.sendAction("set_passkey_registration_passkey_name", {
              passkeyRegistrationSessionId: registration.id,
              passkeyName
            })

            if (!result.ok) return result.errorCode

            window.location.href = "/account"
          }}
        />
      ) : registration ? (
        <button type="button" onClick={() => create(registration)}>
          Create a passkey
        </button>
      ) : identityVerificationSessionId === undefined ? (
        <button type="button" onClick={start}>
          Start
        </button>
      ) : (
${indent(8, createCheckElement({ ...options, email, phone }, "/add-passkey"))}
      )}
      <p>
        <a href="/account">Back to your account</a>
      </p>
    </>
  )
}`
}

const secondSteps = {
  totp: {
    method: "totp",
    field: "totp",
    action: "totp",
    label: "The 6 digits your app shows",
    numeric: true,
    upperCase: false
  },
  email: {
    method: "email_code",
    field: "emailCode",
    action: "email_code",
    label: "The 8 letters and digits we sent by email",
    numeric: false,
    upperCase: true
  },
  phone: {
    method: "phone_code",
    field: "phoneCode",
    action: "phone_code",
    label: "The 6 digits we sent by text",
    numeric: true,
    upperCase: false
  }
} as const

type SecondStep = keyof typeof secondSteps

const getSecondSteps = ({ twoFactor }: PageOptions) =>
  (["totp", "email", "phone"] as const).filter((key) => twoFactor?.[key])

const normalize = (upperCase: boolean) =>
  `code${withoutSeparators}${upperCase ? ".toUpperCase()" : ""}`

function createSetUpTwoFactorPage(options: PageOptions): string {
  const steps = getSecondSteps(options)
  const sends = steps.filter((key) => key !== "totp")
  const totp = steps.includes("totp")
  const { accountSwitching } = options

  const verify = (key: SecondStep) => {
    const { action, field, label, numeric, upperCase } = secondSteps[key]

    return `<FieldForm
  key="${key}"
  label="${label}"
  button="Turn on"${numeric ? '\n  inputMode="numeric"' : ""}
  autoComplete="one-time-code"
  onSubmit={async (code) => {
    const result = await authClient.sendAction("verify_two_factor_registration_${action}", {
      twoFactorRegistrationSessionId: registrationId,
      ${field}: ${normalize(upperCase)}
    })

    if (!result.ok) return result.errorCode

    setRecoveryCodes(result.values.recoveryCodes ?? [])
  }}
/>`
  }

  const buttons = [
    ...(totp
      ? [
          `<button type="button" onClick={() => issueKey(registrationId)}>
  Use an authenticator app
</button>`
        ]
      : []),
    ...sends.map((key) => {
      const button = `<button type="button" onClick={() => send${key === "phone" ? "Text" : "Email"}(registrationId)}>
  Use codes by ${key === "phone" ? "text" : "email"}
</button>`

      return `{checks.${key === "phone" ? "hasPhoneNumber" : "hasEmailAddress"} && (
${indent(2, button)}
)}`
    })
  ]

  const isOnlyTOTP = sends.length === 0
  const contacts = sends.map((key) => (key === "phone" ? "phone number" : "email address"))

  // An account can have another contact, or none if it came from a provider.
  const missingContact = `{${sends
    .map((key) => "!checks." + (key === "phone" ? "hasPhoneNumber" : "hasEmailAddress"))
    .join(" && ")} && (
  <p>
    Your account needs ${contacts[0] === "phone number" ? "a" : "an"} ${contacts.join(" or ")} for this. Add one with
    https://authts.dev/docs/account/${sends[0]}
  </p>
)}`

  return `import { InvalidTwoFactorRegistrationSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { ${accountSwitching ? "useEffect, " : ""}useState } from "react"
import { auth } from "../lib/auth"
import { authClient${accountSwitching ? ", setShownSessionId" : ""} } from "../lib/auth-client"
import { FieldForm } from "../lib/field-form"
import { IdentityCheck } from "../lib/identity-check"
import { runAction } from "../lib/run-action"
import { requireSession } from "../lib/session"

const loadPage = createServerFn().handler(async () => {
  const session = await requireSession()
  const user = await auth.getUser(session.userId)

  // Adding another method later also takes the password and the second step.
  if (user.twoFactorEnabled) throw redirect({ href: "/account" })
${loadAccounts(options) ? "\n  " + loadAccounts(options) + "\n" : ""}
  return {
${indent(4, getChecks(options))},
    registrationId: await loadRegistrationId(session.id)${accountSwitching ? ",\n    sessionId: session.id" : ""}
  }
})

// The setup in progress, once the person has confirmed it's them.
async function loadRegistrationId(sessionId: string) {
  try {
    const { twoFactorRegistrationSession: registration } =
      await auth.validateRequestTwoFactorRegistrationSessionToken(getRequest())

    return registration.sessionId === sessionId && registration.identityVerified
      ? registration.id
      : null
  } catch (error) {
    if (error instanceof InvalidTwoFactorRegistrationSessionTokenError) return null
    throw error
  }
}

export const Route = createFileRoute("/set-up-two-factor")({
  // Without this, the last step would load the page again and hide the recovery codes.
  staleTime: Infinity,
  loader: () => loadPage(),
  component: SetUpTwoFactorPage
})

function SetUpTwoFactorPage() {
  const { checks, registrationId${accountSwitching ? ", sessionId" : ""} } = Route.useLoaderData()
  const router = useRouter()
  const [identityVerificationSessionId, setIdentityVerificationSessionId] = useState<string>()
${totp ? "  const [totpKey, setTotpKey] = useState<string>()\n" : ""}${
    isOnlyTOTP
      ? ""
      : `  const [sent, setSent] = useState<${sends.map((key) => `"${key}"`).join(" | ")}>()\n`
  }  const [recoveryCodes, setRecoveryCodes] = useState<string[]>()
${accountSwitching ? showSession : ""}
  function start() {
    void runAction(async () => {
      const result = await authClient.sendAction("start_two_factor_registration")
      if (!result.ok) return result.errorCode

      setIdentityVerificationSessionId(result.values.identityVerificationSessionId)
    })
  }
${
  totp
    ? `
  function issueKey(twoFactorRegistrationSessionId: string) {
    void runAction(async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_totp_key", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) return result.errorCode

${isOnlyTOTP ? "" : "      setSent(undefined)\n"}      setTotpKey(result.values.totpKey)
    })
  }
`
    : ""
}${sends
    .map(
      (key) => `
  function send${key === "phone" ? "Text" : "Email"}(twoFactorRegistrationSessionId: string) {
    void runAction(async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_${key}_code", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) return result.errorCode

${totp ? "      setTotpKey(undefined)\n" : ""}      setSent("${key}")
    })
  }
`
    )
    .join("")}
  if (recoveryCodes !== undefined) {
    return (
      <>
        <h1>Two-step verification is on</h1>
        <p>Save these recovery codes now. You can’t see them again, and each one works once.</p>
        <pre>{recoveryCodes.join("\\n")}</pre>
        <a href="/account">I saved them</a>
      </>
    )
  }

  return (
    <>
      <h1>Set up two-step verification</h1>
${totp ? "" : indent(6, missingContact) + "\n"}      {registrationId !== null ? (
        <>
${indent(
  10,
  lines(
    ...buttons,
    totp &&
      `{totpKey !== undefined && (
  <>
    <p>
      Add this key to your app: <code>{totpKey}</code>
    </p>
${indent(4, verify("totp"))}
  </>
)}`,
    ...sends.map(
      (key) => `{sent === "${key}" && (
${indent(2, verify(key))}
)}`
    )
  )
)}
        </>
      ) : identityVerificationSessionId === undefined ? (
        <button type="button" onClick={start}>
          Start
        </button>
      ) : (
${indent(8, createCheckElement(options, "/set-up-two-factor"))}
      )}
      <p>
        <a href="/account">Back to your account</a>
      </p>
    </>
  )
}`
}

function createVerifyTwoFactorPage(options: PageOptions): string {
  const steps = getSecondSteps(options)
  const sends = steps.filter((key) => key !== "totp")

  const verify = (key: SecondStep) => {
    const { action, field, label, numeric, upperCase } = secondSteps[key]

    return `<FieldForm
  key="${key}"
  label="${label}"
  button="Sign in"${numeric ? '\n  inputMode="numeric"' : ""}
  autoComplete="one-time-code"
  onSubmit={async (code) => {
    const result = await authClient.sendAction("verify_two_factor_verification_${action}", {
      twoFactorVerificationSessionId,
      ${field}: ${normalize(upperCase)}
    })

    if (!result.ok) return result.errorCode

    window.location.href = "/account"
  }}
/>`
  }

  return `import { InvalidTwoFactorVerificationSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
${sends.length > 0 ? 'import { useState } from "react"\n' : ""}import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { FieldForm } from "../lib/field-form"
${sends.length > 0 ? 'import { runAction } from "../lib/run-action"\n' : ""}
const loadPage = createServerFn().handler(async () => {
  try {
    const { twoFactorVerificationSession } =
      await auth.validateRequestTwoFactorVerificationSessionToken(getRequest())

    const { id, twoFactorMethods } = twoFactorVerificationSession
    return { twoFactorVerificationSessionId: id, twoFactorMethods }
  } catch (error) {
    if (error instanceof InvalidTwoFactorVerificationSessionTokenError) {
      throw redirect({ href: "/sign-in" })
    }

    throw error
  }
})

export const Route = createFileRoute("/verify-two-factor")({
  loader: () => loadPage(),
  component: VerifyTwoFactorPage
})

function VerifyTwoFactorPage() {
  // Only what this person set up, and your app still offers.
  const { twoFactorVerificationSessionId, twoFactorMethods } = Route.useLoaderData()
${
  sends.length > 0
    ? `  const [sent, setSent] = useState<${sends.map((key) => `"${key}"`).join(" | ")}>()\n`
    : ""
}${sends
    .map(
      (key) => `
  function send${key === "phone" ? "Text" : "Email"}() {
    void runAction(async () => {
      const result = await authClient.sendAction("issue_two_factor_verification_${key}_code", {
        twoFactorVerificationSessionId
      })

      if (!result.ok) return result.errorCode

      setSent("${key}")
    })
  }
`
    )
    .join("")}
  return (
    <>
      <h1>Enter your second step</h1>
${indent(
  6,
  lines(
    ...steps.map((key) => {
      const has = `twoFactorMethods.includes("${secondSteps[key].method}")`

      return key === "totp"
        ? `{${has} && (
${indent(2, verify(key))}
)}`
        : `{${has} &&
  (sent === "${key}" ? (
${indent(4, verify(key))}
  ) : (
    <button type="button" onClick={send${key === "phone" ? "Text" : "Email"}}>
      Send a code by ${key === "phone" ? "text" : "email"}
    </button>
  ))}`
    }),
    `<FieldForm
  key="recovery"
  label="Or a recovery code"
  button="Use a recovery code"
  autoComplete="off"
  onSubmit={async (code) => {
    const result = await authClient.sendAction("verify_two_factor_verification_recovery_code", {
      twoFactorVerificationSessionId,
      recoveryCode: ${normalize(true)}
    })

    if (!result.ok) return result.errorCode

    window.location.href = "/account"
  }}
/>`
  )
)}
    </>
  )
}`
}

/** The files of the pages by path, in the order people need them. */
export function createPages(options: PageOptions): Record<string, string> {
  const { email, phone, emailCode, phoneCode, passkey, twoFactor, allowSignup } = options
  const signup = allowSignup && (email || phone)

  const pages = {
    "src/lib/run-action.ts": runActionFile,
    ...((signup || emailCode || phoneCode || passkey || twoFactor) && {
      "src/lib/field-form.tsx": fieldFormFile
    }),
    "src/lib/session.ts": sessionFile,
    ...(signup && { "src/routes/sign-up.tsx": createSignUpPage(options) }),
    "src/routes/sign-in.tsx": createSignInPage(options),
    "src/routes/account.tsx": createAccountPage(options),
    ...((passkey || twoFactor) && {
      "src/lib/identity-check.tsx": createIdentityCheckFile(options)
    }),
    ...(passkey && {
      "src/lib/webauthn.ts": webauthn,
      "src/routes/add-passkey.tsx": createAddPasskeyPage(options)
    }),
    ...(twoFactor && {
      "src/routes/set-up-two-factor.tsx": createSetUpTwoFactorPage(options),
      "src/routes/verify-two-factor.tsx": createVerifyTwoFactorPage(options)
    })
  }

  return Object.fromEntries(
    Object.entries(pages).map(([path, source]) => [path, wrapActions(source)])
  )
}
