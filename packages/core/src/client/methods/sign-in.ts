import type { AuthUser } from "../../core/auth-database"
import type { PasswordRequiredResult } from "../../endpoints/sign-in/code"
import type { PasskeySignInAttempt } from "../../endpoints/sign-in/passkey"
import type { FlowTokens } from "../../verification-code/flow"
import type { AuthClientInternals } from "../core/auth-client-internals"
import { AuthError } from "../lib/auth-error"
import { endFlow } from "../lib/end-flow"
import { reviveUser } from "../lib/revive-user"
import type { StoredSessions } from "../lib/session-storage"
import { runWebauthn, type WebauthnAssertion } from "../lib/webauthn"

/** Exactly one identifier: whichever you pass selects the channel. */
export type SendSignInCodeInput =
  | { emailAddress: string; phoneNumber?: never }
  | { phoneNumber: string; emailAddress?: never }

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

/** An email address and its password. */
export interface SignInWithPasswordInput {
  emailAddress: string
  password: string
}

/** The new account's password. */
export interface SetSignupPasswordInput {
  /** 10 to 100 printable ASCII characters. */
  password: string
  /** Applied to the new account. */
  additionalFields?: Record<string, string | number | boolean>
}

/** The address whose password to reset. */
export interface StartPasswordResetInput {
  emailAddress: string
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

/** `POST /sign-in/send-code`. */
export async function sendSignInCode(
  internals: AuthClientInternals,
  input: SendSignInCodeInput
): Promise<void> {
  const generation = internals.tokenStore.generation()
  const tokens = await internals.fetchJson<FlowTokens>({
    method: "POST",
    path: "/sign-in/send-code",
    body: input
  })

  if (internals.tokenStore.generation() === generation)
    Object.assign(internals.flowTokens, tokens)
}

/** `POST /sign-in/cancel`. */
export async function cancelSignIn(
  internals: AuthClientInternals
): Promise<void> {
  const { signInSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        method: "POST",
        path: "/sign-in/cancel",
        body: { signInSessionToken }
      }),
    () => ["signInSessionToken"]
  )
}

/** `POST /sign-in/code`; stores the token it returns. */
export async function signInWithCode(
  internals: AuthClientInternals,
  input: SignInWithCodeInput
): Promise<SignInResult | PasswordRequiredResult> {
  await refreshActiveToken(internals)
  const accountChange = internals.accountChange
  const result = await internals.fetchJson<
    SignInResponse | PasswordRequiredResult
  >({
    method: "POST",
    path: "/sign-in/code",
    body: {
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

  return storeSignIn(internals, accountChange, result)
}

/** `POST /sign-in/password`; stores the token it returns. */
export async function signInWithPassword(
  internals: AuthClientInternals,
  input: SignInWithPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "/sign-in/password", input)
}

/** `POST /sign-in/set-password`; stores the token it returns. */
export async function setSignupPassword(
  internals: AuthClientInternals,
  input: SetSignupPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "/sign-in/set-password", {
    ...input,
    signInSessionToken: internals.flowTokens.signInSessionToken
  })
}

/** `POST /reset-password/start`. */
export async function startPasswordReset(
  internals: AuthClientInternals,
  input: StartPasswordResetInput
): Promise<void> {
  const generation = internals.tokenStore.generation()
  const tokens = await internals.fetchJson<FlowTokens>({
    method: "POST",
    path: "/reset-password/start",
    body: input
  })

  if (internals.tokenStore.generation() === generation)
    Object.assign(internals.flowTokens, tokens)
}

/** `POST /reset-password/cancel`. */
export async function cancelPasswordReset(
  internals: AuthClientInternals
): Promise<void> {
  const { passwordResetSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        method: "POST",
        path: "/reset-password/cancel",
        body: { passwordResetSessionToken }
      }),
    () => ["passwordResetSessionToken"]
  )
}

/** `POST /reset-password/verify`. */
export async function verifyPasswordReset(
  internals: AuthClientInternals,
  input: VerifyPasswordResetInput
): Promise<void> {
  const { passwordResetSessionToken } = internals.flowTokens
  await internals.fetchJson({
    method: "POST",
    path: "/reset-password/verify",
    body: { ...input, passwordResetSessionToken }
  })
}

/** `POST /reset-password/set-new-password`; stores the token it returns. */
export async function setPasswordResetNewPassword(
  internals: AuthClientInternals,
  input: SetNewPasswordInput
): Promise<SignInResult> {
  await refreshActiveToken(internals)
  return completeSignIn(internals, "/reset-password/set-new-password", {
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

/** `POST /sign-in/passkey/start`. Optional before `signInWithPasskey`. */
export async function startPasskeySignIn(
  internals: AuthClientInternals
): Promise<void> {
  const createdAt = Date.now()
  const start = internals.fetchJson<PasskeySignInAttempt>({
    method: "POST",
    path: "/sign-in/passkey/start"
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

/** `POST /sign-in/passkey/cancel`, and aborts the prompt. */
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
    method: "POST",
    path: "/sign-in/passkey/cancel",
    body: { passkeySigninAttemptId: attempt.passkeySigninAttemptId }
  })
}

/** Asks for a passkey, then `POST /sign-in/passkey`. */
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
    const result = await completeSignIn(internals, "/sign-in/passkey", {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...assertion
    })
    if (internals.passkeySignIn === attempt) delete internals.passkeySignIn

    return result
  } catch (error) {
    if (
      internals.passkeySignIn === attempt &&
      error instanceof AuthError &&
      (error.code === "passkeySigninAttemptNotFound" ||
        error.code === "conflict")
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

/** `POST /sign-in/guest`; stores the token it returns. */
export async function signInAsGuest(
  internals: AuthClientInternals,
  input: SignInAsGuestInput = {}
): Promise<SignInResult> {
  // A cached token hides an ended session
  if (internals.sessionStore) internals.tokenStore.clear()
  await refreshActiveToken(internals)
  return completeSignIn(internals, "/sign-in/guest", input)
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
      if (!(error instanceof AuthError && error.code === "unauthenticated"))
        throw error
    }
  }
}

async function completeSignIn(
  internals: AuthClientInternals,
  path: string,
  body: unknown
): Promise<SignInResult> {
  const accountChange = internals.accountChange
  return storeSignIn(
    internals,
    accountChange,
    await internals.fetchJson<SignInResponse>({
      method: "POST",
      path: `${path}`,
      body
    })
  )
}

async function storeSignIn(
  internals: AuthClientInternals,
  accountChange: Promise<unknown>,
  result: SignInResponse
): Promise<SignInResult> {
  const user = reviveUser(result.user)
  if (internals.accountChange !== accountChange) {
    if (internals.sessionStore) {
      await internals.fetchJson({
        method: "POST",
        path: "/sign-out",
        body: { userId: user.id },
        bearer: result.token
      })
    } else {
      let change = accountChange
      // The change's own hint must land first
      while (change !== internals.accountChange) {
        change = internals.accountChange
        await change
      }
      internals.superseded.push({ userId: user.id, token: result.token })
      await internals.revokeSuperseded()
    }
    throw new Error("The sign-in was superseded by an account change.")
  }
  const generation = internals.tokenStore.invalidate()
  if (internals.sessionStore) {
    if (!result.sessionToken || typeof result.multiUser !== "boolean")
      throw new Error("The server did not return a native session credential.")
    let previous: StoredSessions | undefined
    let stored: boolean
    try {
      previous = await internals.sessionStore.read()
      stored = await internals.sessionStore.put(
        user.id,
        result.sessionToken,
        result.multiUser,
        () => internals.tokenStore.generation() === generation
      )
    } catch (error) {
      const held = await internals.sessionStore.read().catch(() => undefined)
      if (!held || held.accounts[user.id] !== result.sessionToken) {
        await internals
          .fetchJson({
            method: "POST",
            path: "/sign-out",
            body: {},
            bearer: result.token
          })
          .catch(() => {})
        // The cached token's session may have ended
        if (internals.tokenStore.generation() === generation)
          internals.tokenStore.clear()
        throw error
      }
      previous ??= held
      stored = true
    }
    if (!stored) {
      await internals.fetchJson({
        method: "POST",
        path: "/sign-out",
        body: {},
        bearer: result.token
      })
      throw new Error("The sign-in was superseded by an account change.")
    }
    if (internals.tokenStore.generation() !== generation)
      throw new Error("The sign-in was superseded by an account change.")
    internals.tokenStore.set(result.token)
    if (!result.multiUser) {
      for (const [id, credential] of Object.entries(previous.accounts)) {
        if (id === user.id) continue
        try {
          const old = await internals.exchangeSession(credential)
          if (old)
            await internals.fetchJson({
              method: "POST",
              path: "/sign-out",
              body: {},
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
  if (internals.tokenStore.generation() !== generation)
    throw new Error("The sign-in was superseded by an account change.")
  internals.flowTokens = {}
  delete internals.passkeyVerificationChallenge
  if (!internals.sessionStore) internals.tokenStore.set(result.token)
  return { user, token: internals.tokenStore.get()?.token ?? result.token }
}
