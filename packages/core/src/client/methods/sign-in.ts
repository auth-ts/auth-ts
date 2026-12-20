import type { AuthUser } from "../../core/auth-database"
import type { PasswordRequiredResult } from "../../endpoints/sign-in/code"
import type { PasskeySignInAttempt } from "../../endpoints/sign-in/passkey"
import type { FlowTokens } from "../../verification-code/flow"
import type { AuthClientInternals } from "../core/auth-client-internals"
import { AuthError } from "../lib/auth-error"
import { endFlow } from "../lib/end-flow"
import { reviveUser } from "../lib/revive-user"
import { runWebauthn, type WebauthnAssertion } from "../lib/webauthn"

/** Exactly one identifier: whichever you pass selects the channel. */
export type SendSignInCodeInput =
  | { email: string; phoneNumber?: never }
  | { phoneNumber: string; email?: never }

/** The code, and any declared sign-up fields. */
export interface SignInWithCodeInput {
  /** The code the user entered. */
  code: string
  /** Applied only if this verification creates the account. */
  additionalFields?: Record<string, string | number | boolean>
}

/** What a completed sign-in returns. */
export interface SignInResult {
  /** The signed-in user. */
  user: AuthUser
  /** The access token for the new session, already stored by the client. */
  token: string
}

/** An email address or a username, and its password. */
export type SignInWithPasswordInput =
  | { email: string; username?: never; password: string }
  | { username: string; email?: never; password: string }

/** The new account's password. */
export interface SetSignupPasswordInput {
  /** 10 to 100 printable ASCII characters. */
  password: string
  /** 3 to 31 letters, digits, `_` or `-`. Signs in in any case. */
  username?: string
  /** Applied to the new account. */
  additionalFields?: Record<string, string | number | boolean>
}

/** The address whose password to reset. */
export interface StartPasswordResetInput {
  email: string
}

/** The emailed reset code. */
export interface VerifyPasswordResetInput {
  /** The code the user entered. */
  code: string
}

/** The password to set. */
export interface SetNewPasswordInput {
  /** 10 to 100 printable ASCII characters. */
  newPassword: string
}

/** `start_email_code_signin`. */
export async function sendSignInCode(
  internals: AuthClientInternals,
  input: SendSignInCodeInput
): Promise<void> {
  const generation = internals.tokenStore.generation()
  const channel = input.phoneNumber === undefined ? "email" : "phone"
  const tokens = await internals.fetchJson<FlowTokens>({
    action: `start_${channel}_code_signin`,
    values: input
  })

  if (internals.tokenStore.generation() === generation) {
    Object.assign(internals.flowTokens, tokens)
    internals.signInChannel = channel
  }
}

/** `cancel_email_code_signin`. */
export async function cancelSignIn(
  internals: AuthClientInternals
): Promise<void> {
  const { signInSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        action: `cancel_${internals.signInChannel ?? "email"}_code_signin`,
        values: { signInSessionToken }
      }),
    () => ["signInSessionToken"]
  )
}

/** `verify_email_code_signin_email_code`; stores the token it returns. */
export async function signInWithCode(
  internals: AuthClientInternals,
  input: SignInWithCodeInput
): Promise<SignInResult | PasswordRequiredResult> {
  await refreshActiveToken(internals)
  const generation = internals.tokenStore.generation()
  const result = await internals.fetchJson<
    SignInResponse | PasswordRequiredResult
  >({
    action:
      internals.signInChannel === "phone"
        ? "verify_phone_code_signin_phone_code"
        : "verify_email_code_signin_email_code",
    values: {
      ...input,
      signInSessionToken: internals.flowTokens.signInSessionToken
    }
  })
  if ("passwordRequired" in result) {
    if (!internals.config.password) {
      throw new Error(
        "The server has passwords on: pass `password: true` to createAuthClient."
      )
    }
    return result
  }

  return storeSignIn(internals, result, generation)
}

/** `sign_in`; stores the token it returns. */
export async function signInWithPassword(
  internals: AuthClientInternals,
  input: SignInWithPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "sign_in", input)
}

/** `set_signup_password`; stores the token it returns. */
export async function setSignupPassword(
  internals: AuthClientInternals,
  input: SetSignupPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "set_signup_password", {
    ...input,
    signInSessionToken: internals.flowTokens.signInSessionToken
  })
}

/** `start_password_reset`. */
export async function startPasswordReset(
  internals: AuthClientInternals,
  input: StartPasswordResetInput
): Promise<void> {
  const generation = internals.tokenStore.generation()
  const tokens = await internals.fetchJson<FlowTokens>({
    action: "start_password_reset",
    values: input
  })

  if (internals.tokenStore.generation() === generation)
    Object.assign(internals.flowTokens, tokens)
}

/** `cancel_password_reset`. */
export async function cancelPasswordReset(
  internals: AuthClientInternals
): Promise<void> {
  const { passwordResetSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        action: "cancel_password_reset",
        values: { passwordResetSessionToken }
      }),
    () => ["passwordResetSessionToken"]
  )
}

/** `verify_password_reset_email_code`. */
export async function verifyPasswordReset(
  internals: AuthClientInternals,
  input: VerifyPasswordResetInput
): Promise<void> {
  const { passwordResetSessionToken } = internals.flowTokens
  await internals.fetchJson({
    action: "verify_password_reset_email_code",
    values: { ...input, passwordResetSessionToken }
  })
}

/** `set_password_reset_new_password`; stores the token it returns. */
export async function setPasswordResetNewPassword(
  internals: AuthClientInternals,
  input: SetNewPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "set_password_reset_new_password", {
    ...input,
    passwordResetSessionToken: internals.flowTokens.passwordResetSessionToken
  })
}

/** How the passkey is asked for. */
export interface PasskeyPromptInput {
  /** Aborts the passkey prompt. */
  signal?: AbortSignal
}

/** How a passkey sign-in prompts. */
export interface SignInWithPasskeyInput extends PasskeyPromptInput {
  /** `"conditional"` offers passkeys in a field's autofill. */
  mediation?: "conditional"
}

const PASSKEY_SIGN_IN_REFRESH = 50 * 60 * 1000
const PASSKEY_SIGN_IN_LIFETIME = 60 * 60 * 1000

/** `start_passkey_signin`. Optional before `signInWithPasskey`. */
export async function startPasskeySignIn(
  internals: AuthClientInternals
): Promise<void> {
  const createdAt = Date.now()
  const start = internals.fetchJson<PasskeySignInAttempt>({
    action: "start_passkey_signin"
  })
  internals.passkeySignInStart = start
  try {
    const attempt = await start
    if (internals.passkeySignInStart === start)
      internals.passkeySignIn = { ...attempt, createdAt }
  } finally {
    if (internals.passkeySignInStart === start)
      delete internals.passkeySignInStart
  }
}

/** `cancel_passkey_signin`, and aborts the prompt. */
export async function cancelPasskeySignIn(
  internals: AuthClientInternals
): Promise<void> {
  const held = internals.passkeySignIn
  const start = internals.passkeySignInStart
  delete internals.passkeySignIn
  delete internals.passkeySignInStart
  internals.passkeySignInCall?.abort()
  const attempt = (await start?.catch(() => undefined)) ?? held
  if (!attempt) return
  await internals.fetchJson({
    action: "cancel_passkey_signin",
    values: { passkeySigninAttemptId: attempt.passkeySigninAttemptId }
  })
}

/** Asks for a passkey, then `verify_passkey_signin_webauthn_signature`. */
export async function signInWithPasskey(
  internals: AuthClientInternals,
  input: SignInWithPasskeyInput = {}
): Promise<SignInResult> {
  if (input.signal?.aborted)
    throw input.signal.reason ?? new Error("The passkey prompt was aborted.")
  internals.passkeySignInCall?.abort()
  const call = new AbortController()
  internals.passkeySignInCall = call
  const forward = () => call.abort(input.signal?.reason)
  input.signal?.addEventListener("abort", forward)
  let attempt: AuthClientInternals["passkeySignIn"]
  let assertion: WebauthnAssertion
  try {
    if (
      !internals.passkeySignIn ||
      Date.now() >= internals.passkeySignIn.createdAt + PASSKEY_SIGN_IN_REFRESH
    ) {
      await startPasskeySignIn(internals)
    }
    attempt = internals.passkeySignIn
    if (call.signal.aborted || !attempt) {
      throw (
        call.signal.reason ?? new Error("The passkey sign-in was cancelled.")
      )
    }
    const { webauthnChallenge, createdAt } = attempt
    assertion = await runWebauthn(
      internals,
      call.signal,
      (webauthn, signal) =>
        webauthn.get({
          challenge: webauthnChallenge,
          ...(input.mediation ? { mediation: input.mediation } : {}),
          ...internals.config.passkey,
          signal
        }),
      input.mediation
        ? createdAt + PASSKEY_SIGN_IN_LIFETIME - Date.now()
        : undefined
    )
  } finally {
    input.signal?.removeEventListener("abort", forward)
  }
  await refreshActiveToken(internals)

  try {
    const result = await completeSignIn(
      internals,
      "verify_passkey_signin_webauthn_signature",
      {
        passkeySigninAttemptId: attempt.passkeySigninAttemptId,
        ...assertion
      }
    )
    if (internals.passkeySignIn === attempt) delete internals.passkeySignIn

    return result
  } catch (error) {
    if (
      internals.passkeySignIn === attempt &&
      error instanceof AuthError &&
      (error.errorCode === "passkey_signin_attempt_not_found" ||
        error.errorCode === "conflict")
    ) {
      delete internals.passkeySignIn
    }
    throw error
  }
}

/** Input for anonymous sign-in. */
export interface SignInAsGuestInput {
  additionalFields?: Record<string, string | number | boolean>
}

/** `sign_in_as_guest`; stores the token it returns. */
export async function signInAsGuest(
  internals: AuthClientInternals,
  input: SignInAsGuestInput = {}
): Promise<SignInResult> {
  // A cached token hides an ended session
  if (internals.sessionStore) internals.tokenStore.clear()
  await refreshActiveToken(internals)
  return completeSignIn(internals, "sign_in_as_guest", input)
}

type SignInResponse = SignInResult & {
  sessionToken?: string
  multiUser?: boolean
}

async function refreshActiveToken(internals: AuthClientInternals) {
  if (internals.sessionStore && (await internals.sessionStore.read()).active) {
    try {
      await internals.requireToken()
    } catch (error) {
      if (
        !(
          error instanceof AuthError &&
          error.errorCode === "invalid_auth_session_token"
        )
      )
        throw error
    }
  }
}

async function completeSignIn(
  internals: AuthClientInternals,
  action: string,
  values: object
): Promise<SignInResult> {
  const generation = internals.tokenStore.generation()
  return storeSignIn(
    internals,
    await internals.fetchJson<SignInResponse>({
      action,
      values
    }),
    generation
  )
}

async function storeSignIn(
  internals: AuthClientInternals,
  result: SignInResponse,
  generation: number
): Promise<SignInResult> {
  const user = reviveUser(result.user)
  const moved = internals.tokenStore.generation() !== generation
  internals.tokenStore.invalidate()
  internals.flowTokens = {}
  delete internals.passkeyVerificationChallenge
  if (!internals.sessionStore) {
    if (moved) internals.tokenStore.clear()
    else internals.tokenStore.set(result.token)
  } else {
    if (!result.sessionToken || typeof result.multiUser !== "boolean")
      throw new Error("The server did not return a native session credential.")
    const previous = await internals.sessionStore.read()
    await internals.sessionStore.put(
      user.id,
      result.sessionToken,
      result.multiUser,
      () => true
    )
    internals.tokenStore.set(result.token)
    if (!result.multiUser) {
      for (const [id, credential] of Object.entries(previous.accounts)) {
        if (id === user.id) continue
        try {
          const old = await internals.exchangeSession(credential)
          if (old)
            await internals.fetchJson({
              action: "sign_out",
              values: {},
              bearer: old.token
            })
          await internals.sessionStore.remove(id, credential)
        } catch {
          internals.log.warn("Superseded session revocation could not complete")
        }
      }
    }
    await internals.revokeReplaced().catch(() => {
      internals.log.warn("Replaced session revocation could not complete")
    })
  }
  return { user, token: result.token }
}
