import type { AuthUser } from "../../core/auth-database"
import type { IdentityVerificationResult } from "../../endpoints/user/verify"
import { ACTION_TOKEN_FIELDS } from "../../shared/action-token-fields"
import type { FlowTokenField, FlowTokens } from "../../verification-code/flow"
import type { AuthClientInternals } from "../core/auth-client-internals"
import { AuthError } from "../lib/auth-error"
import { reviveUser } from "../lib/revive-user"

/** The flat body accepted by profile updates. */
export type UpdateUserInput = {
  name?: string
  image?: string
} & Record<string, string | number | boolean | undefined>

/** `POST /user`: the signed-in user, as stored after the update. */
export async function updateUser(
  internals: AuthClientInternals,
  input: UpdateUserInput
): Promise<AuthUser> {
  const user = await internals.fetchJson<AuthUser>({
    method: "POST",
    path: "/user",
    body: input,
    authenticated: true
  })
  return reviveUser(user)
}

/** How far a sign-out reaches, for each account it applies to. */
export type SignOutScope = "local" | "global"

/** Input for signing out. */
export interface SignOutInput {
  /**
   * `local` ends this browser's session; `global` ends every session of the user.
   * @default "local"
   */
  scope?: SignOutScope
  /** One user to sign out, under `multiUser`. Omit it to sign out everyone here. */
  userId?: string
}

/** `POST /sign-out`, then forgets the token. */
export async function signOut(
  internals: AuthClientInternals,
  input: SignOutInput = {}
): Promise<void> {
  const scope = input.scope ?? "local"
  const generation = internals.sessionStore
    ? internals.tokenStore.invalidate()
    : internals.tokenStore.generation()
  if (internals.sessionStore) {
    const stored = await internals.sessionStore.read()
    const targets = Object.entries(stored.accounts).filter(
      ([id]) => input.userId === undefined || id === input.userId
    )
    if (input.userId !== undefined && !targets.length)
      throw new AuthError("notFound", 404, "No such signed-in account.")
    for (const [id, credential] of targets) {
      const result = await internals.exchangeSession(credential)
      if (result)
        await internals.fetchJson({
          method: "POST",
          path: "/sign-out",
          body: { scope },
          bearer: result.token
        })
      await internals.sessionStore.remove(id, credential)
    }
    if (
      internals.tokenStore.generation() === generation &&
      (input.userId === undefined || input.userId === stored.active)
    ) {
      internals.tokenStore.clear()
      internals.flowTokens = {}
    }
    return
  }
  try {
    await internals.fetchJson({
      method: "POST",
      path: "/sign-out",
      body: { scope, ...(input.userId ? { userId: input.userId } : {}) },
      authenticated: true
    })
  } catch (error) {
    // Nothing to sign out of is the outcome this asked for, not a failure to
    // report to someone who has already clicked the button.
    if (!(error instanceof AuthError && error.code === "unauthenticated")) {
      throw error
    }
  }

  if (internals.tokenStore.generation() === generation) {
    internals.tokenStore.invalidate()
    internals.tokenStore.clear()
  }
}

/** Input for revoking one of the user's sessions. */
export interface RevokeSessionInput {
  /** The session's id, from your `sessions` table. */
  id: string
}

/** Input for a step taking a code. */
export interface VerifyCodeInput {
  /** The code the user entered. */
  code: string
}

/** Input for setting the new email address. */
export interface SetNewEmailAddressInput {
  newEmailAddress: string
}

/** Input for setting the new phone number. */
export interface SetNewPhoneNumberInput {
  /** E.164. */
  newPhoneNumber: string
}

async function post(
  internals: AuthClientInternals,
  path: string,
  field: FlowTokenField,
  body: object = {}
) {
  const generation = internals.tokenStore.generation()
  const result = await internals.fetchJson<unknown>({
    method: "POST",
    path: `${path}`,
    body: { ...body, [field]: internals.flowTokens[field] },
    authenticated: true
  })
  if (internals.tokenStore.generation() !== generation)
    throw new AuthError(
      "unauthenticated",
      401,
      "The account changed during the request."
    )

  return result
}

async function start(internals: AuthClientInternals, path: string) {
  const generation = internals.tokenStore.generation()
  const tokens = await internals.fetchJson<FlowTokens>({
    method: "POST",
    path: `${path}`,
    authenticated: true
  })
  if (internals.tokenStore.generation() === generation)
    Object.assign(internals.flowTokens, tokens)
}

/** `POST /user/verify/send-code`. */
export async function sendIdentityCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/verify/send-code",
    "identityVerificationSessionToken"
  )
}

/** `POST /user/verify/revoke-code`. */
export async function revokeIdentityCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/verify/revoke-code",
    "identityVerificationSessionToken"
  )
}

/** `POST /user/verify`. */
export async function verifyIdentity(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<IdentityVerificationResult> {
  const result = await post(
    internals,
    "/user/verify",
    "identityVerificationSessionToken",
    input
  )
  delete internals.flowTokens.identityVerificationSessionToken

  return result as IdentityVerificationResult
}

/** `POST /user/verify/cancel`. */
export async function cancelIdentityVerification(
  internals: AuthClientInternals
): Promise<IdentityVerificationResult> {
  const result = (await post(
    internals,
    "/user/verify/cancel",
    "identityVerificationSessionToken"
  )) as IdentityVerificationResult
  delete internals.flowTokens.identityVerificationSessionToken
  delete internals.flowTokens[ACTION_TOKEN_FIELDS[result.verifyingAction]]

  return result
}

/** `POST /user/update-email/start`. */
export async function startEmailUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/update-email/start")
}

/** `POST /user/update-email/cancel`. */
export async function cancelEmailUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/update-email/cancel",
    "emailAddressUpdateSessionToken"
  )
  delete internals.flowTokens.emailAddressUpdateSessionToken
}

/** `POST /user/update-email/set-new-email-address`. */
export async function setNewEmailAddress(
  internals: AuthClientInternals,
  input: SetNewEmailAddressInput
): Promise<void> {
  await post(
    internals,
    "/user/update-email/set-new-email-address",
    "emailAddressUpdateSessionToken",
    input
  )
}

/** `POST /user/update-email/send-code`. */
export async function sendEmailUpdateCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/update-email/send-code",
    "emailAddressUpdateSessionToken"
  )
}

/** `POST /user/update-email/verify`. */
export async function verifyEmailUpdate(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<AuthUser> {
  const user = await post(
    internals,
    "/user/update-email/verify",
    "emailAddressUpdateSessionToken",
    input
  )
  delete internals.flowTokens.emailAddressUpdateSessionToken

  return reviveUser(user as AuthUser)
}

/** `POST /user/update-phone/start`. */
export async function startPhoneUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/update-phone/start")
}

/** `POST /user/update-phone/cancel`. */
export async function cancelPhoneUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/update-phone/cancel",
    "phoneNumberUpdateSessionToken"
  )
  delete internals.flowTokens.phoneNumberUpdateSessionToken
}

/** `POST /user/update-phone/set-new-phone-number`. */
export async function setNewPhoneNumber(
  internals: AuthClientInternals,
  input: SetNewPhoneNumberInput
): Promise<void> {
  await post(
    internals,
    "/user/update-phone/set-new-phone-number",
    "phoneNumberUpdateSessionToken",
    input
  )
}

/** `POST /user/update-phone/send-code`. */
export async function sendPhoneUpdateCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/user/update-phone/send-code",
    "phoneNumberUpdateSessionToken"
  )
}

/** `POST /user/update-phone/verify`. */
export async function verifyPhoneUpdate(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<AuthUser> {
  const user = await post(
    internals,
    "/user/update-phone/verify",
    "phoneNumberUpdateSessionToken",
    input
  )
  delete internals.flowTokens.phoneNumberUpdateSessionToken

  return reviveUser(user as AuthUser)
}

/** `POST /user/delete/start`. */
export async function startUserDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/delete/start")
}

/** `POST /user/delete/cancel`. */
export async function cancelUserDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await post(internals, "/user/delete/cancel", "accountDeletionSessionToken")
  delete internals.flowTokens.accountDeletionSessionToken
}

/** `DELETE /user`, then forgets the session. */
export async function deleteUser(
  internals: AuthClientInternals
): Promise<void> {
  const stored = await internals.sessionStore?.read()
  const generation = internals.tokenStore.generation()
  const { accountDeletionSessionToken } = internals.flowTokens
  await internals.fetchJson({
    method: "DELETE",
    path: "/user",
    body: { accountDeletionSessionToken },
    authenticated: true
  })

  const credential = stored?.active && stored.accounts[stored.active]
  if (stored?.active && credential)
    await internals.sessionStore?.remove(stored.active, credential)
  if (internals.tokenStore.generation() === generation) {
    internals.tokenStore.invalidate()
    internals.tokenStore.clear()
    internals.flowTokens = {}
  }
}

/** `POST /sessions/revoke/start`. */
export async function startSessionRevocation(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/sessions/revoke/start")
}

/** `POST /sessions/revoke/cancel`. */
export async function cancelSessionRevocation(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "/sessions/revoke/cancel",
    "sessionRevocationSessionToken"
  )
  delete internals.flowTokens.sessionRevocationSessionToken
}

/** `DELETE /sessions/:id`. */
export async function revokeSession(
  internals: AuthClientInternals,
  { id }: RevokeSessionInput
): Promise<void> {
  const { sessionRevocationSessionToken } = internals.flowTokens
  await internals.fetchJson({
    method: "DELETE",
    path: `/sessions/${encodeURIComponent(id)}`,
    body: { sessionRevocationSessionToken },
    authenticated: true
  })
  delete internals.flowTokens.sessionRevocationSessionToken
}
