import type { AuthUser } from "../../core/auth-database"
import type {
  Passkey,
  PasskeyNameSuggestion,
  WebauthnCredentialIdsResult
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

/** `update_user`, returning the updated user. */
export async function updateUser(
  internals: AuthClientInternals,
  input: UpdateUserInput
): Promise<AuthUser> {
  const user = await internals.fetchJson<AuthUser>({
    action: "update_user",
    values: input,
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

/** `sign_out`, then forgets the token. */
export async function signOut(
  internals: AuthClientInternals,
  input: SignOutInput = {}
): Promise<void> {
  const action = input.scope === "global" ? "sign_out_all_devices" : "sign_out"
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
      throw new AuthError("not_found", 404, "No such signed-in account.")
    const failures = (await internals.revokeReplaced())
      .filter(({ userId }) => targeted(userId))
      .map(({ error }) => error)
    let activeEnded = targeted(stored.active ?? "")
    for (const [id, credential] of targets) {
      try {
        const result = await internals.exchangeSession(credential)
        if (result) await internals.fetchJson({ action, bearer: result.token })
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
      action,
      values: input.userId === undefined ? {} : { userId: input.userId },
      authenticated: true
    })
  } catch (error) {
    // Already signed out is success.
    if (
      !(
        error instanceof AuthError &&
        error.errorCode === "invalid_auth_session_token"
      )
    ) {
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
  action: string,
  field: FlowTokenField,
  values: object = {}
) {
  const generation = internals.tokenStore.generation()
  const result = await internals.fetchJson<unknown>({
    action,
    values: { ...values, [field]: internals.flowTokens[field] },
    authenticated: true
  })
  if (internals.tokenStore.generation() !== generation)
    throw new AuthError(
      "invalid_auth_session_token",
      401,
      "The account changed during the request."
    )

  return result
}

async function start(
  internals: AuthClientInternals,
  action: string,
  values?: object
) {
  const generation = internals.tokenStore.generation()
  const { passkeyVerificationChallenge, ...tokens } = await internals.fetchJson<
    FlowTokens & { passkeyVerificationChallenge: string }
  >({
    action,
    ...(values ? { values } : {}),
    authenticated: true
  })
  if (internals.tokenStore.generation() === generation) {
    Object.assign(internals.flowTokens, tokens)
    internals.passkeyVerificationChallenge = passkeyVerificationChallenge
  }
}

/** `issue_identity_verification_email_code`. */
export async function sendIdentityCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "issue_identity_verification_email_code",
    "identityVerificationSessionToken"
  )
}

/** `revoke_identity_verification_email_code`. */
export async function revokeIdentityCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "revoke_identity_verification_email_code",
    "identityVerificationSessionToken"
  )
}

/** `verify_identity_verification_email_code`. */
export async function verifyIdentity(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<IdentityVerificationResult> {
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "verify_identity_verification_email_code",
        "identityVerificationSessionToken",
        input
      ),
    () => ["identityVerificationSessionToken"]
  )
}

/** Asks for a passkey, then `verify_identity_verification_passkey_webauthn_signature`. */
export async function verifyIdentityWithPasskey(
  internals: AuthClientInternals,
  input: PasskeyPromptInput = {}
): Promise<IdentityVerificationResult> {
  const challenge = internals.passkeyVerificationChallenge
  if (!challenge)
    throw new AuthError(
      "invalid_identity_verification_session_token",
      401,
      "Start the action again."
    )
  const { webauthnCredentialIds } = await getWebauthnCredentialIds(internals)
  if (webauthnCredentialIds.length === 0)
    throw new AuthError("passkey_not_found", 404, "No passkey is registered.")

  const assertion = await runWebauthn(
    internals,
    input.signal,
    (webauthn, signal) =>
      webauthn.get({
        challenge,
        allowCredentialIds: webauthnCredentialIds,
        ...internals.config.passkey,
        signal
      })
  )
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "verify_identity_verification_passkey_webauthn_signature",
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

/** `verify_identity_verification_user_password`. */
export async function verifyIdentityWithPassword(
  internals: AuthClientInternals,
  input: VerifyIdentityWithPasswordInput
): Promise<IdentityVerificationResult> {
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "verify_identity_verification_user_password",
        "identityVerificationSessionToken",
        input
      ),
    () => ["identityVerificationSessionToken"]
  )
}

/** `start_password_update`. */
export async function startPasswordUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_password_update")
}

/** `cancel_password_update`. */
export async function cancelPasswordUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(internals, "cancel_password_update", "passwordUpdateSessionToken"),
    () => ["passwordUpdateSessionToken"]
  )
}

/** `set_password_update_new_password`. */
export async function setPasswordUpdateNewPassword(
  internals: AuthClientInternals,
  input: SetNewPasswordInput
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "set_password_update_new_password",
        "passwordUpdateSessionToken",
        input
      ),
    () => ["passwordUpdateSessionToken"]
  )
}

/** `start_username_update`. */
export async function startUsernameUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_username_update")
}

/** `cancel_username_update`. */
export async function cancelUsernameUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(internals, "cancel_username_update", "usernameUpdateSessionToken"),
    () => ["usernameUpdateSessionToken"]
  )
}

/** `set_username_update_new_username`. */
export async function setNewUsername(
  internals: AuthClientInternals,
  input: SetNewUsernameInput
): Promise<AuthUser> {
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "set_username_update_new_username",
        "usernameUpdateSessionToken",
        input
      ),
    () => ["usernameUpdateSessionToken"]
  )

  return reviveUser(user)
}

/** `cancel_identity_verification`. */
export async function cancelIdentityVerification(
  internals: AuthClientInternals
): Promise<IdentityVerificationResult> {
  return endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_identity_verification",
        "identityVerificationSessionToken"
      ),
    (result: IdentityVerificationResult) => [
      "identityVerificationSessionToken",
      ACTION_TOKEN_FIELDS[result.verifyingAction]
    ]
  )
}

/** `start_email_address_update`. */
export async function startEmailUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_email_address_update")
}

/** `cancel_email_address_update`. */
export async function cancelEmailUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(internals, "cancel_email_address_update", "emailUpdateSessionToken"),
    () => ["emailUpdateSessionToken"]
  )
}

/** `set_email_address_update_new_email_address`. */
export async function setNewEmail(
  internals: AuthClientInternals,
  input: SetNewEmailInput
): Promise<void> {
  await post(
    internals,
    "set_email_address_update_new_email_address",
    "emailUpdateSessionToken",
    input
  )
}

/** `send_email_address_update_new_email_address_verification_code`. */
export async function sendEmailUpdateCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "send_email_address_update_new_email_address_verification_code",
    "emailUpdateSessionToken"
  )
}

/** `verify_email_address_update_new_email_address_verification_code`. */
export async function verifyEmailUpdate(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<AuthUser> {
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "verify_email_address_update_new_email_address_verification_code",
        "emailUpdateSessionToken",
        input
      ),
    () => ["emailUpdateSessionToken"]
  )

  return reviveUser(user)
}

/** `start_phone_number_update`. */
export async function startPhoneUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_phone_number_update")
}

/** `cancel_phone_number_update`. */
export async function cancelPhoneUpdate(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_phone_number_update",
        "phoneNumberUpdateSessionToken"
      ),
    () => ["phoneNumberUpdateSessionToken"]
  )
}

/** `set_phone_number_update_new_phone_number`. */
export async function setNewPhoneNumber(
  internals: AuthClientInternals,
  input: SetNewPhoneNumberInput
): Promise<void> {
  await post(
    internals,
    "set_phone_number_update_new_phone_number",
    "phoneNumberUpdateSessionToken",
    input
  )
}

/** `send_phone_number_update_new_phone_number_verification_code`. */
export async function sendPhoneUpdateCode(
  internals: AuthClientInternals
): Promise<void> {
  await post(
    internals,
    "send_phone_number_update_new_phone_number_verification_code",
    "phoneNumberUpdateSessionToken"
  )
}

/** `verify_phone_number_update_new_phone_number_verification_code`. */
export async function verifyPhoneUpdate(
  internals: AuthClientInternals,
  input: VerifyCodeInput
): Promise<AuthUser> {
  const user = await endFlow<AuthUser>(
    internals,
    () =>
      post(
        internals,
        "verify_phone_number_update_new_phone_number_verification_code",
        "phoneNumberUpdateSessionToken",
        input
      ),
    () => ["phoneNumberUpdateSessionToken"]
  )

  return reviveUser(user)
}

/** `start_account_deletion`. */
export async function startUserDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_account_deletion")
}

/** `cancel_account_deletion`. */
export async function cancelUserDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(internals, "cancel_account_deletion", "accountDeletionSessionToken"),
    () => ["accountDeletionSessionToken"]
  )
}

/** `confirm_account_deletion`, then forgets the session. */
export async function deleteUser(
  internals: AuthClientInternals
): Promise<void> {
  const stored = await internals.sessionStore?.read()
  const generation = internals.tokenStore.generation()
  const { accountDeletionSessionToken } = internals.flowTokens
  await internals.fetchJson({
    action: "confirm_account_deletion",
    values: { accountDeletionSessionToken },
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

/** `start_session_revocation`. */
export async function startSessionRevocation(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_session_revocation")
}

/** `cancel_session_revocation`. */
export async function cancelSessionRevocation(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_session_revocation",
        "sessionRevocationSessionToken"
      ),
    () => ["sessionRevocationSessionToken"]
  )
}

/** `confirm_session_revocation`. */
export async function revokeSession(
  internals: AuthClientInternals,
  { id }: RevokeSessionInput
): Promise<void> {
  const { sessionRevocationSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        action: "confirm_session_revocation",
        values: { id, sessionRevocationSessionToken },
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

/** `get_passkeys`, oldest first. */
export async function listPasskeys(
  internals: AuthClientInternals
): Promise<Passkey[]> {
  const passkeys = await internals.fetchJson<Passkey[]>({
    action: "get_passkeys",
    authenticated: true
  })

  return passkeys.map(revivePasskey)
}

/** `get_webauthn_credential_ids`, oldest first. */
export async function getWebauthnCredentialIds(
  internals: AuthClientInternals
): Promise<WebauthnCredentialIdsResult> {
  return internals.fetchJson<WebauthnCredentialIdsResult>({
    action: "get_webauthn_credential_ids",
    authenticated: true
  })
}

/** `start_passkey_registration`. */
export async function startPasskeyRegistration(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_passkey_registration")
}

/** `start_provider_connection`. */
export async function startProviderConnection(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_provider_connection")
}

/** `cancel_provider_connection`. */
export async function cancelProviderConnection(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_provider_connection",
        "providerConnectionSessionToken"
      ),
    () => ["providerConnectionSessionToken"]
  )
}

/** `start_identity_deletion`. */
export async function startIdentityDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await start(internals, "start_identity_deletion")
}

/** `cancel_identity_deletion`. */
export async function cancelIdentityDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_identity_deletion",
        "identityDeletionSessionToken"
      ),
    () => ["identityDeletionSessionToken"]
  )
}

/** `confirm_identity_deletion`. */
export async function deleteIdentity(
  internals: AuthClientInternals,
  { id }: DeleteIdentityInput
): Promise<void> {
  const { identityDeletionSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        action: "confirm_identity_deletion",
        values: { id, identityDeletionSessionToken },
        authenticated: true
      }),
    () => ["identityDeletionSessionToken"]
  )
}

/** `cancel_passkey_registration`. */
export async function cancelPasskeyRegistration(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(
        internals,
        "cancel_passkey_registration",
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
  const [token, { webauthnCredentialIds }] = await Promise.all([
    internals.requireToken(),
    getWebauthnCredentialIds(internals)
  ])
  const userId = decodeToken(token)?.claims.sub
  if (!userId)
    throw new AuthError(
      "invalid_auth_session_token",
      401,
      "You are not signed in."
    )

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
        excludeCredentialIds: webauthnCredentialIds,
        signal
      })
  )
  const suggestion = await post(
    internals,
    "set_passkey_registration_passkey_webauthn_credential",
    "passkeyRegistrationSessionToken",
    { webauthnAuthenticatorData }
  )

  return suggestion as PasskeyNameSuggestion
}

/** `set_passkey_registration_passkey_name`: the new passkey. */
export async function setPasskeyName(
  internals: AuthClientInternals,
  input: SetPasskeyNameInput
): Promise<Passkey> {
  const passkey = await endFlow<Passkey>(
    internals,
    () =>
      post(
        internals,
        "set_passkey_registration_passkey_name",
        "passkeyRegistrationSessionToken",
        input
      ),
    () => ["passkeyRegistrationSessionToken"]
  )

  return revivePasskey(passkey)
}

/** `start_passkey_deletion`. */
export async function startPasskeyDeletion(
  internals: AuthClientInternals,
  input: StartPasskeyDeletionInput
): Promise<void> {
  await start(internals, "start_passkey_deletion", input)
}

/** `cancel_passkey_deletion`. */
export async function cancelPasskeyDeletion(
  internals: AuthClientInternals
): Promise<void> {
  await endFlow(
    internals,
    () =>
      post(internals, "cancel_passkey_deletion", "passkeyDeletionSessionToken"),
    () => ["passkeyDeletionSessionToken"]
  )
}

/** `confirm_passkey_deletion`. */
export async function deletePasskey(
  internals: AuthClientInternals,
  { id }: DeletePasskeyInput
): Promise<void> {
  const { passkeyDeletionSessionToken } = internals.flowTokens
  await endFlow(
    internals,
    () =>
      internals.fetchJson({
        action: "confirm_passkey_deletion",
        values: { id, passkeyDeletionSessionToken },
        authenticated: true
      }),
    () => ["passkeyDeletionSessionToken"]
  )
}
