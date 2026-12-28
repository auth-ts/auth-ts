import { type AuthDatabase, createAuth } from "../../src/index"
import {
  type ActionErrorCode,
  type ActionInput,
  type ActionName,
  type ActionOutput,
  type ActionResult,
  createAuthClient
} from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase

const send = async (): Promise<void> => {}

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const equal = <T extends true>(value?: T): T | undefined => value
const accept = <T>(value: T): T => value

// The actions that take no values.
type EmptyAction = {
  [A in ActionName]: ActionInput<A> extends Record<string, never> ? A : never
}[ActionName]

const auth = createAuth({
  database,
  username: {},
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  passkey: {},
  password: {
    sendPasswordResetEmailCodeEmail: send,
    twoFactor: { sendTwoFactorEmailCode: send }
  }
})

export const emptyInputs = async (action: EmptyAction): Promise<void> => {
  const client = createAuthClient()
  const configured = createAuthClient<typeof auth>()
  await client.sendAction(action)
  await client.sendAction(action, {})
  await client.sendAction("start_email_address_update")
  await client.sendAction("start_email_address_update", {})
  await client.sendAction("start_email_address_update", undefined)
  await configured.sendAction("start_email_address_update")
  await configured.sendAction("start_email_address_update", {})
  // @ts-expect-error not an object
  await client.sendAction(action, 1)
  // @ts-expect-error it takes no values
  await client.sendAction(action, { whatever: true })
  // @ts-expect-error not an object
  await client.sendAction("start_email_address_update", 1)
  // @ts-expect-error not an object
  await configured.sendAction("start_email_address_update", 1)
  // @ts-expect-error not an object
  await client.sendAction("start_email_address_update", "a")
  // @ts-expect-error not an object
  await client.sendAction("start_email_address_update", [1])

  await client.sendAction("cancel_signup", {
    signupSessionId: "a",
    // @ts-expect-error the server reads the cookie
    signupSessionToken: "ignored"
  })

  await configured.sendAction("cancel_signup", {
    signupSessionId: "a",
    // @ts-expect-error the server reads the cookie
    signupSessionToken: "ignored"
  })

  // @ts-expect-error say which sign-up the page shows
  await client.sendAction("cancel_signup")
  // @ts-expect-error say which sign-up the page shows
  await configured.sendAction("cancel_signup", {})
  // @ts-expect-error it takes no values
  await client.sendAction("start_account_deletion", { whatever: true })
  // @ts-expect-error it takes no values
  await configured.sendAction("start_account_deletion", { whatever: true })

  const values = { whatever: true }
  // @ts-expect-error a variable is no different
  await client.sendAction("start_account_deletion", values)
  // @ts-expect-error a variable is no different
  await configured.sendAction("start_account_deletion", values)
  // @ts-expect-error not an object
  accept<ActionInput<"start_email_address_update">>(1)
}

export const optionalInputs = async (): Promise<void> => {
  const client = createAuthClient()
  const configured = createAuthClient<typeof auth>()
  await client.sendAction("sign_out")
  await client.sendAction("sign_out", {})
  await client.sendAction("sign_out", { sessionId: "a", forgetDevice: true })
  await configured.sendAction("sign_out")
  await configured.sendAction("sign_out", {})
  // @ts-expect-error not an object
  await client.sendAction("sign_out", 1)
  // @ts-expect-error the server reads the cookie
  await client.sendAction("sign_out", { sessionToken: "ignored" })
  // @ts-expect-error account switching is off
  await configured.sendAction("sign_out", { sessionId: "a" })
}

export const rememberMe = async (): Promise<void> => {
  const client = createAuthClient()
  const configured = createAuthClient<typeof auth>()
  const values = { emailAddress: "a@example.com", password: "example" }
  await client.sendAction("sign_in", { ...values, rememberMe: false })
  await configured.sendAction("sign_in", { ...values, rememberMe: false })
  await client.sendAction("start_phone_code_signin", { phoneNumber: "+1", rememberMe: false })
  await client.sendAction("start_email_code_signin", { emailAddress: "a", rememberMe: true })
  await client.sendAction("start_oauth_signin", { provider: "acme", rememberMe: false })
  await client.sendAction("start_signup", { emailAddress: "a", rememberMe: false })
  await configured.sendAction("start_signup", { emailAddress: "a", rememberMe: false })
  await client.sendAction("start_password_reset", { username: "a", rememberMe: false })
  await configured.sendAction("start_password_reset", { emailAddress: "a", rememberMe: false })
  await client.sendAction("start_account_recovery", { recoveryCode: "a", rememberMe: false })
  // @ts-expect-error not a boolean
  await client.sendAction("sign_in", { ...values, rememberMe: "false" })
  // @ts-expect-error not a boolean
  await configured.sendAction("sign_in", { ...values, rememberMe: 30 })
  // @ts-expect-error passed to verify_passkey_signin_webauthn_signature
  await client.sendAction("start_passkey_signin", { rememberMe: false })

  await client.sendAction("verify_email_code_signin_email_code", {
    emailCodeSigninSessionId: "a",
    emailCode: "a",
    // @ts-expect-error passed to start_email_code_signin
    rememberMe: false
  })
}

export const unions = async (action: "sign_in" | "start_email_address_update"): Promise<void> => {
  const client = createAuthClient()
  const configured = createAuthClient<typeof auth>()
  const values = { emailAddress: "a@example.com", password: "example" }
  // @ts-expect-error signing in needs values
  await client.sendAction(action)
  // @ts-expect-error signing in needs values
  await configured.sendAction(action)
  // @ts-expect-error starting takes none
  await client.sendAction(action, values)
  // @ts-expect-error starting takes none
  await configured.sendAction(action, values)

  if (action === "sign_in") {
    await client.sendAction(action, values)
    await configured.sendAction(action, values)
  } else {
    await client.sendAction(action)
    await configured.sendAction(action)
  }

  const optional = Date.now() > 0 ? "sign_out" : "start_email_address_update"
  await client.sendAction(optional)
  await configured.sendAction(optional)
  // @ts-expect-error only one of them takes it
  await client.sendAction(optional, { forgetDevice: true })

  const username = Date.now() > 0 ? "set_username" : "check_username_availability"
  await client.sendAction(username, { username: "ada" })
  await configured.sendAction(username, { username: "ada" })
  // @ts-expect-error both need a username
  await client.sendAction(username)
  // @ts-expect-error both need a username
  await configured.sendAction(username)

  const verify = Date.now() > 0 ? "verify_password_reset_email_code" : "set_username"
  // @ts-expect-error each needs another value
  await client.sendAction(verify, { username: "ada" })
  // @ts-expect-error each needs another value
  await configured.sendAction(verify, { emailCode: "a" })
}

type NewCode = "start_signup" | "start_password_reset" | "start_account_deletion"

export const generic = async <A extends NewCode>(
  action: A,
  values: ActionInput<A>,
  other: ActionInput<"sign_in">
): Promise<ActionResult<A>> => {
  const client = createAuthClient()
  // @ts-expect-error the values of another action
  await client.sendAction(action, other)
  // @ts-expect-error some of them need values
  await client.sendAction(action)
  return await client.sendAction(action, values)
}

export const outputs = async (
  result: ActionResult<"start_passkey_signin" | "check_username_availability">
): Promise<void> => {
  equal<
    Equal<
      ActionOutput<"start_passkey_signin" | "check_username_availability">,
      ActionOutput<"start_passkey_signin"> | ActionOutput<"check_username_availability">
    >
  >()

  const client = createAuthClient()
  const configured = createAuthClient<typeof auth>()
  const action = Date.now() > 0 ? "start_passkey_signin" : "check_username_availability"
  // @ts-expect-error neither returns this
  accept<ActionOutput<typeof action>>({ foo: "a" })

  if (result.ok) {
    if ("available" in result.values) {
      result.values.available satisfies boolean
    } else {
      result.values.webauthnChallenge satisfies string
      result.values.passkeySigninAttemptId satisfies string
    }
  }

  for (const result of [
    await client.sendAction("sign_out"),
    await configured.sendAction("sign_out")
  ]) {
    result.requestId satisfies string
    if (result.ok) equal<Equal<typeof result, { ok: true; requestId: string; values: {} }>>()
    else result.errorCode satisfies ActionErrorCode<"sign_out">
  }

  const verified = await configured.sendAction("verify_two_factor_verification_email_code", {
    twoFactorVerificationSessionId: "a",
    emailCode: "a"
  })

  // @ts-expect-error the server keeps it in a cookie
  if (verified.ok) accept(verified.values.sessionToken)

  const started = await configured.sendAction("start_email_address_update")

  if (started.ok) {
    // The identity check has its own ID, unless passwords are the only method.
    equal<
      Equal<
        typeof started.values,
        { emailAddressUpdateSessionId: string; identityVerificationSessionId?: string }
      >
    >()
  }

  const signedIn = await configured.sendAction("sign_in", { emailAddress: "a", password: "b" })

  if (!signedIn.ok) {
    signedIn.errorCode satisfies ActionErrorCode<"sign_in">
    // @ts-expect-error only when the second step started
    accept(signedIn.twoFactorVerificationSessionId)

    if (signedIn.errorCode === "two_factor_required") {
      signedIn.twoFactorVerificationSessionId satisfies string
    }
  }

  type Mixed = "sign_in" | "verify_password_update_user_password"

  const mixed = await client.sendAction<Mixed>("sign_in", {
    emailAddress: "a",
    password: "b",
    passwordUpdateSessionId: "a"
  })

  if (!mixed.ok) {
    equal<Equal<typeof mixed.errorCode, ActionErrorCode<Mixed>>>()

    if (mixed.errorCode === "two_factor_required") {
      // @ts-expect-error only the sign-in has a second step
      accept(mixed.twoFactorVerificationSessionId)

      if ("twoFactorVerificationSessionId" in mixed) {
        mixed.twoFactorVerificationSessionId satisfies string
      }
    }
  }

  const registered = await configured.sendAction("start_two_factor_deletion", {
    twoFactorMethod: "totp"
  })

  if (!registered.ok) {
    // @ts-expect-error it never starts the second step of a sign-in
    accept(registered.twoFactorVerificationSessionId)
  }
}
