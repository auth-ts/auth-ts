import type { AuthUser } from "../../core/auth-database"
import type {
  Passkey,
  PasskeyNameSuggestion
} from "../../endpoints/user/passkeys"
import type { IdentityVerificationResult } from "../../endpoints/user/verify"
import { ACTION_TOKEN_FIELDS } from "../../shared/action-token-fields"
import type { FlowTokenField, FlowTokens } from "../../verification-code/flow"
import type { AuthClientInternals } from "../core/auth-client-internals"
import { AuthError } from "../lib/auth-error"
import { decodeToken } from "../lib/decode-token"
import { endFlow } from "../lib/end-flow"
import { reviveUser } from "../lib/revive-user"
import { runWebauthn } from "../lib/webauthn"
import type { PasskeyPromptInput, SetNewPasswordInput } from "./sign-in"

/** The flat body accepted by profile updates. */
export type UpdateUserInput = {
  name?: string
  image?: string
  /** The username in other capitals. */
  displayUsername?: string
} & Record<string, string | number | boolean | undefined>

/** `POST /user`, returning the updated user. */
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

/** How far a sign-out reaches. */
export type SignOutScope = "local" | "global"

/** Input for signing out. */
export interface SignOutInput {
  /**
   * `local` ends this browser's session; `global` ends every session of the user.
   * @default "local"
   */
  scope?: SignOutScope
  /** One user to sign out, under `multiUser`. Omit to sign out everyone here. */
  userId?: string
}

/** `POST /sign-out`, then forgets the token. */
export async function signOut(
  internals: AuthClientInternals,
  input: SignOutInput = {}
): Promise<void> {
  const scope = input.scope === undefined ? "local" : input.scope
  const generation = internals.sessionStore
    ? internals.tokenStore.invalidate()
    : internals.tokenStore.generation()
  if (internals.sessionStore) {
    const stored = await internals.sessionStore.read()
    const targeted = (id: string) =>
      input.userId === undefined || id === input.userId
    const targets = Object.entries(stored.accounts).filter(([id]) =>
      targeted(id)
    )
    if (
      !targets.length &&
      input.userId !== undefined &&
      !stored.replaced.some(({ userId }) => userId === input.userId)
    )
      throw new AuthError("notFound", 404, "No such signed-in account.")
    const failures = (await internals.revokeReplaced())
      .filter(({ userId }) => targeted(userId))
      .map(({ error }) => error)
    let activeEnded = targeted(stored.active ?? "")
    for (const [id, credential] of targets) {
      try {
        const result = await internals.exchangeSession(credential)
        if (result)
          await internals.fetchJson({
            method: "POST",
            path: "/sign-out",
            body: { scope },
            bearer: result.token
          })
        await internals.sessionStore.remove(id, credential)
      } catch (error) {
        failures.push(error)
        if (id === stored.active) activeEnded = false
      }
    }
    if (internals.tokenStore.generation() === generation && activeEnded) {
      internals.tokenStore.clear()
      internals.flowTokens = {}
      delete internals.passkeyVerificationChallenge
    }
    if (failures.length) throw failures[0]
    return
  }
  try {
    await internals.fetchJson({
      method: "POST",
      path: "/sign-out",
      body: {
        scope,
        ...(input.userId === undefined ? {} : { userId: input.userId })
      },
      authenticated: true
    })
  } catch (error) {
    // Already signed out is success.
    if (!(error instanceof AuthError && error.code === "unauthenticated")) {
      throw error
    }
  }

  if (internals.tokenStore.generation() === generation) {
    internals.tokenStore.invalidate()
    internals.tokenStore.clear()
    delete internals.passkeyVerificationChallenge
  }
}

/** Input for revoking one of the user's sessions. */
export interface RevokeSessionInput {
  /** The session's id, from your `sessions` table. */
  id: string
}

/** Input for disconnecting one provider. */
export interface DeleteIdentityInput {
  /** The identity's id, from your `identities` table. */
  id: string
}

/** Input for a step taking a code. */
export interface VerifyCodeInput {
  /** The code the user entered. */
  code: string
}

/** Input for setting the new email address. */
export interface SetNewEmailInput {
  newEmail: string
}

/** Input for setting the new phone number. */
export interface SetNewPhoneNumberInput {
  /** E.164. */
  newPhoneNumber: string
}

/** Input for setting the new username. */
export interface SetNewUsernameInput {
  /** As typed; `null` removes the username. */
  newUsername: string | null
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

async function start(
  internals: AuthClientInternals,
  path: string,
  body?: object
) {
  const generation = internals.tokenStore.generation()
  const { passkeyVerificationChallenge, ...tokens } = await internals.fetchJson<
    FlowTokens & { passkeyVerificationChallenge: string }
  >({
    method: "POST",
    path: `${path}`,
    body,
    authenticated: true
  })
  if (internals.tokenStore.generation() === generation) {
    Object.assign(internals.flowTokens, tokens)
    internals.passkeyVerificationChallenge = passkeyVerificationChallenge
  }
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
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/verify",
        "identityVerificationSessionToken",
        input
      ),
    () => ["identityVerificationSessionToken"]
  )
}

/** Asks for a passkey, then `POST /user/verify/passkey`. */
export async function verifyIdentityWithPasskey(
  internals: AuthClientInternals,
  input: PasskeyPromptInput = {}
): Promise<IdentityVerificationResult> {
  const challenge = internals.passkeyVerificationChallenge
  if (!challenge)
    throw new AuthError("invalidCode", 401, "Start the action again.")
  const passkeys = await listPasskeys(internals)
  if (passkeys.length === 0)
    throw new AuthError("passkeyNotFound", 404, "No passkey is registered.")

  const assertion = await runWebauthn(
    internals,
    input.signal,
    (webauthn, signal) =>
      webauthn.get({
        challenge,
        allowCredentialIds: passkeys.map(
          (passkey) => passkey.webauthnCredentialId
        ),
        ...internals.config.passkey,
        signal
      })
  )
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/verify/passkey",
        "identityVerificationSessionToken",
        assertion
      ),
    () => ["identityVerificationSessionToken"]
  )
}

/** The account's current password. */
export interface VerifyIdentityWithPasswordInput {
  password: string
}

/** `POST /user/verify/password`. */
export async function verifyIdentityWithPassword(
  internals: AuthClientInternals,
  input: VerifyIdentityWithPasswordInput
): Promise<IdentityVerificationResult> {
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/verify/password",
        "identityVerificationSessionToken",
        input
      ),
    () => ["identityVerificationSessionToken"]
  )
}

/** `POST /user/update-password/start`. */
export async function startPasswordUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/update-password/start")
}

/** `POST /user/update-password/cancel`. */
export async function cancelPasswordUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/update-password/cancel",
        "passwordUpdateSessionToken"
      ),
    () => ["passwordUpdateSessionToken"]
  )
}

/** `POST /user/update-password/set-new-password`. */
export async function setPasswordUpdateNewPassword(
  internals: AuthClientInternals,
  input: SetNewPasswordInput
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/update-password/set-new-password",
        "passwordUpdateSessionToken",
        input
      ),
    () => ["passwordUpdateSessionToken"]
  )
}

/** `POST /user/update-username/start`. */
export async function startUsernameUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/update-username/start")
}

/** `POST /user/update-username/cancel`. */
export async function cancelUsernameUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/update-username/cancel",
        "usernameUpdateSessionToken"
      ),
    () => ["usernameUpdateSessionToken"]
  )
}

/** `POST /user/update-username/set-new-username`. */
export async function setNewUsername(
  internals: AuthClientInternals,
  input: SetNewUsernameInput
): Promise<AuthUser> {
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "/user/update-username/set-new-username",
        "usernameUpdateSessionToken",
        input
      ),
    () => ["usernameUpdateSessionToken"]
  )

  return reviveUser(user)
}

/** `POST /user/verify/cancel`. */
export async function cancelIdentityVerification(
  internals: AuthClientInternals
): Promise<IdentityVerificationResult> {
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/verify/cancel",
        "identityVerificationSessionToken"
      ),
    (result: IdentityVerificationResult) => [
      "identityVerificationSessionToken",
      ACTION_TOKEN_FIELDS[result.verifyingAction]
    ]
  )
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
  await endFlow(
    internals,
    () =>
      post(internals, "/user/update-email/cancel", "emailUpdateSessionToken"),
    () => ["emailUpdateSessionToken"]
  )
}

/** `POST /user/update-email/set-new-email`. */
export async function setNewEmail(
  internals: AuthClientInternals,
  input: SetNewEmailInput
): Promise<void> {
  await post(
    internals,
    "/user/update-email/set-new-email",
    "emailUpdateSessionToken",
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
    "emailUpdateSessionToken"
  )
}

/** `POST /user/update-email/verify`. */
export async function verifyEmailUpdate(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<AuthUser> {
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "/user/update-email/verify",
        "emailUpdateSessionToken",
        input
      ),
    () => ["emailUpdateSessionToken"]
  )

  return reviveUser(user)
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
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/update-phone/cancel",
        "phoneNumberUpdateSessionToken"
      ),
    () => ["phoneNumberUpdateSessionToken"]
  )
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
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "/user/update-phone/verify",
        "phoneNumberUpdateSessionToken",
        input
      ),
    () => ["phoneNumberUpdateSessionToken"]
  )

  return reviveUser(user)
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
  await endFlow(
    internals,
    () => post(internals, "/user/delete/cancel", "accountDeletionSessionToken"),
    () => ["accountDeletionSessionToken"]
  )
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
    delete internals.passkeyVerificationChallenge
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
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/sessions/revoke/cancel",
        "sessionRevocationSessionToken"
      ),
    () => ["sessionRevocationSessionToken"]
  )
}

/** `DELETE /sessions/:id`. */
export async function revokeSession(
  internals: AuthClientInternals,
  { id }: RevokeSessionInput
): Promise<void> {
  const { sessionRevocationSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        method: "DELETE",
        path: `/sessions/${encodeURIComponent(id)}`,
        body: { sessionRevocationSessionToken },
        authenticated: true
      }),
    () => ["sessionRevocationSessionToken"]
  )
}

/** Input for creating the passkey. */
export interface SetPasskeyWebauthnCredentialInput extends PasskeyPromptInput {
  /** Labels the passkey: the user's email address. */
  userName: string
  /** Shown by the authenticator. */
  relyingPartyName?: string
}

/** Input for naming the passkey. */
export interface SetPasskeyNameInput {
  /** Printable ASCII, 1 to 50 characters. */
  passkeyName: string
}

/** Input for starting to delete a passkey. */
export interface StartPasskeyDeletionInput {
  /** The passkey's `id`, from `listPasskeys`. */
  passkeyId: string
}

/** Input for deleting a passkey. */
export interface DeletePasskeyInput {
  /** The passkey the deletion was started for. */
  id: string
}

const revivePasskey = (passkey: Passkey): Passkey => ({
  ...passkey,
  createdAt: new Date(passkey.createdAt),
  updatedAt: new Date(passkey.updatedAt)
})

/** `GET /user/passkeys`, oldest first. */
export async function listPasskeys(
  internals: AuthClientInternals
): Promise<Passkey[]> {
  const passkeys = await internals.fetchJson<Passkey[]>({
    method: "GET",
    path: "/user/passkeys",
    authenticated: true
  })

  return passkeys.map(revivePasskey)
}

/** `POST /user/passkeys/register/start`. */
export async function startPasskeyRegistration(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/user/passkeys/register/start")
}

/** `POST /identities/connect/start`. */
export async function startProviderConnection(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/identities/connect/start")
}

/** `POST /identities/connect/cancel`. */
export async function cancelProviderConnection(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/identities/connect/cancel",
        "providerConnectionSessionToken"
      ),
    () => ["providerConnectionSessionToken"]
  )
}

/** `POST /identities/delete/start`. */
export async function startIdentityDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "/identities/delete/start")
}

/** `POST /identities/delete/cancel`. */
export async function cancelIdentityDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/identities/delete/cancel",
        "identityDeletionSessionToken"
      ),
    () => ["identityDeletionSessionToken"]
  )
}

/** `DELETE /identities/:id`. */
export async function deleteIdentity(
  internals: AuthClientInternals,
  { id }: DeleteIdentityInput
): Promise<void> {
  const { identityDeletionSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        method: "DELETE",
        path: `/identities/${encodeURIComponent(id)}`,
        body: { identityDeletionSessionToken },
        authenticated: true
      }),
    () => ["identityDeletionSessionToken"]
  )
}

/** `POST /user/passkeys/register/cancel`. */
export async function cancelPasskeyRegistration(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/passkeys/register/cancel",
        "passkeyRegistrationSessionToken"
      ),
    () => ["passkeyRegistrationSessionToken"]
  )
}

/** Creates the passkey, then posts its credential. */
export async function setPasskeyWebauthnCredential(
  internals: AuthClientInternals,
  input: SetPasskeyWebauthnCredentialInput
): Promise<PasskeyNameSuggestion> {
  const [token, passkeys] = await Promise.all([
    internals.requireToken(),
    listPasskeys(internals)
  ])
  const userId = decodeToken(token)?.claims.sub
  if (!userId)
    throw new AuthError("unauthenticated", 401, "You are not signed in.")

  const webauthnAuthenticatorData = await runWebauthn(
    internals,
    input.signal,
    (webauthn, signal) =>
      webauthn.create({
        userId,
        userName: input.userName,
        ...(input.relyingPartyName
          ? { relyingPartyName: input.relyingPartyName }
          : {}),
        ...internals.config.passkey,
        excludeCredentialIds: passkeys.map(
          (passkey) => passkey.webauthnCredentialId
        ),
        signal
      })
  )
  const suggestion = await post(
    internals,
    "/user/passkeys/register/set-passkey-webauthn-credential",
    "passkeyRegistrationSessionToken",
    { webauthnAuthenticatorData }
  )

  return suggestion as PasskeyNameSuggestion
}

/** `POST /user/passkeys/register/set-passkey-name`: the new passkey. */
export async function setPasskeyName(
  internals: AuthClientInternals,
  input: SetPasskeyNameInput
): Promise<Passkey> {
  const passkey = await endFlow<Passkey>(
    internals,
    () =>
      post(
        internals,
        "/user/passkeys/register/set-passkey-name",
        "passkeyRegistrationSessionToken",
        input
      ),
    () => ["passkeyRegistrationSessionToken"]
  )

  return revivePasskey(passkey)
}

/** `POST /user/passkeys/delete/start`. */
export async function startPasskeyDeletion(
  internals: AuthClientInternals,
  input: StartPasskeyDeletionInput
): Promise<void> {
  await start(internals, "/user/passkeys/delete/start", input)
}

/** `POST /user/passkeys/delete/cancel`. */
export async function cancelPasskeyDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "/user/passkeys/delete/cancel",
        "passkeyDeletionSessionToken"
      ),
    () => ["passkeyDeletionSessionToken"]
  )
}

/** `DELETE /user/passkeys/:id`. */
export async function deletePasskey(
  internals: AuthClientInternals,
  { id }: DeletePasskeyInput
): Promise<void> {
  const { passkeyDeletionSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        method: "DELETE",
        path: `/user/passkeys/${encodeURIComponent(id)}`,
        body: { passkeyDeletionSessionToken },
        authenticated: true
      }),
    () => ["passkeyDeletionSessionToken"]
  )
}
