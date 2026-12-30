import type { ActionResult } from "./actions"
import {
  type AccountRecoverySession,
  completeAccountRecovery,
  createAccountRecoverySession,
  deleteAccountRecoverySession,
  InvalidAccountRecoverySessionTokenError,
  setAccountRecoverySessionPasskeyAsVerified,
  setAccountRecoverySessionPasskeyWebauthnCredential,
  validateAccountRecoverySessionToken
} from "./account_recovery"
import type { Session } from "./session"
import { isAccountLimitReached } from "./device_session"
import { sendNotificationEmail } from "./emails"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { callOnSignin, isSigninAllowed } from "./lifecycle"
import { emailTypeAccountRecoveredNotification, logActionInternalError } from "./logging"
import {
  checkPasskeyCredentialAvailability,
  getPendingPasskeyCredential,
  verifyPasskeyNamePattern
} from "./passkey"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { getRecoveryCodeUser, verifyRecoveryCodePattern } from "./recovery_code"
import {
  logAccountRecoveryCompletedRequestEvent,
  logAccountRecoveryPasskeyWebauthnSignatureVerificationFailedRequestEvent,
  logAccountRecoveryCodeVerificationFailedRequestEvent,
  logAccountRecoveryStartedRequestEvent
} from "./request_events"
import type { ActionServer } from "./server"
import { createSessionToken } from "./session_token"
import { getUser } from "./user"
import {
  createPasskeyCredential,
  isNextSignCount,
  isPasskeyOwner,
  validatePasskeyRegistrationWebauthnAuthenticator,
  validatePasskeyRegistrationWebauthnClient,
  validatePasskeyVerificationWebauthnAuthenticator,
  validatePasskeyVerificationWebauthnClient
} from "./webauthn"
import { verifyAssertionSignatureWithCOSEPublicKey } from "./webauthn/cose"
import {
  InvalidOrUnknownCOSEPublicKeyError,
  parseAuthenticatorData,
  parseClientDataJSON
} from "./webauthn/parse"

async function validateActionAccountRecoverySession(
  server: ActionServer,
  accountRecoverySessionToken: string
): Promise<
  | { accountRecoverySession: AccountRecoverySession }
  | { errorCode: "invalid_account_recovery_session_token" | "unexpected_error" }
> {
  try {
    return {
      accountRecoverySession: await validateAccountRecoverySessionToken(
        server,
        accountRecoverySessionToken
      )
    }
  } catch (error) {
    if (error instanceof InvalidAccountRecoverySessionTokenError) {
      return { errorCode: "invalid_account_recovery_session_token" }
    }

    logActionInternalError(server, `failed to validate account recovery session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }
}

export async function startAccountRecoveryAction(
  server: ActionServer,
  recoveryCode: string
): Promise<ActionResult<"start_account_recovery">> {
  const { clientIPAddress } = server.actionContext

  // Requests without an IP address would all share one limit.
  if (
    clientIPAddress !== "" &&
    !(await server.recoveryCodeClientIPAddressRateLimit.consume(
      getClientIPAddressRateLimitKey(clientIPAddress)
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  if (!verifyRecoveryCodePattern(recoveryCode)) {
    logAccountRecoveryCodeVerificationFailedRequestEvent(server)
    return { errorCode: "incorrect_recovery_code" }
  }

  let recoveryCodeUser
  let user

  try {
    recoveryCodeUser = await getRecoveryCodeUser(server, recoveryCode)
    user = await getUser(server, recoveryCodeUser.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      logAccountRecoveryCodeVerificationFailedRequestEvent(server)

      return { errorCode: "incorrect_recovery_code" }
    }

    logActionInternalError(server, `failed to get recovery code user: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  // Anyone else has another way to sign in, so the code isn't spent.
  if (!user.passkeyOnly) {
    return { errorCode: "account_recovery_not_available" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(server, `failed to check if signin is allowed: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, user.id)) {
    return { errorCode: "account_limit_reached" }
  }

  let accountRecoverySession
  let accountRecoverySessionSecret: Uint8Array

  try {
    ;({ accountRecoverySession, accountRecoverySessionSecret } = await createAccountRecoverySession(
      server,
      recoveryCodeUser,
      recoveryCode
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "incorrect_recovery_code" }
    }

    logActionInternalError(server, `failed to create account recovery session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logAccountRecoveryStartedRequestEvent(server, user.id, accountRecoverySession.id)

  return {
    values: {
      accountRecoverySessionToken: createSessionToken(
        accountRecoverySession.id,
        accountRecoverySessionSecret
      )
    }
  }
}

export async function cancelAccountRecoveryAction(
  server: ActionServer,
  accountRecoverySessionToken: string
): Promise<ActionResult<"cancel_account_recovery">> {
  const validated = await validateActionAccountRecoverySession(server, accountRecoverySessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { accountRecoverySession } = validated

  try {
    await deleteAccountRecoverySession(server, accountRecoverySession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to delete account recovery session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setAccountRecoveryPasskeyWebauthnCredentialAction(
  server: ActionServer,
  accountRecoverySessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array
): Promise<ActionResult<"set_account_recovery_passkey_webauthn_credential">> {
  const validated = await validateActionAccountRecoverySession(server, accountRecoverySessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { accountRecoverySession } = validated

  if (accountRecoverySession.passkeyVerified) {
    return { errorCode: "passkey_already_verified" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
  } catch (error) {
    if (error instanceof InvalidOrUnknownCOSEPublicKeyError) {
      return { errorCode: "invalid_or_unsupported_public_key" }
    }

    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  try {
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  if (accountRecoverySession.passkeyRegistrationChallenge === null) {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyRegistrationWebauthnClient(
      server,
      webauthnClient,
      accountRecoverySession.passkeyRegistrationChallenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  const credential = createPasskeyCredential(webauthnAuthenticator)
  let credentialAvailable: boolean

  try {
    credentialAvailable = await checkPasskeyCredentialAvailability(server, credential)
  } catch (error) {
    logActionInternalError(
      server,
      `failed to check passkey credential availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!credentialAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  try {
    await setAccountRecoverySessionPasskeyWebauthnCredential(
      server,
      accountRecoverySession.id,
      accountRecoverySession.passkeyRegistrationChallenge,
      credential
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to set account recovery session passkey webauthn credential: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyAccountRecoveryPasskeyWebauthnSignatureAction(
  server: ActionServer,
  accountRecoverySessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array,
  webauthnSignature: Uint8Array,
  webauthnUserHandle: Uint8Array | null
): Promise<ActionResult<"verify_account_recovery_passkey_webauthn_signature">> {
  const validated = await validateActionAccountRecoverySession(server, accountRecoverySessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { accountRecoverySession } = validated

  if (accountRecoverySession.passkeyVerified) {
    return { errorCode: "passkey_already_verified" }
  }

  const credential = getPendingPasskeyCredential(accountRecoverySession)

  if (credential === null) {
    return { errorCode: "webauthn_credential_not_set" }
  }

  if (!isPasskeyOwner(accountRecoverySession, webauthnUserHandle)) {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
    validatePasskeyVerificationWebauthnAuthenticator(server, webauthnAuthenticator, credential)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyVerificationWebauthnClient(
      server,
      webauthnClient,
      accountRecoverySession.passkeyVerificationChallenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  let signatureValid: boolean

  try {
    signatureValid = await verifyAssertionSignatureWithCOSEPublicKey(
      credential.cosePublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  } catch (error) {
    logActionInternalError(
      server,
      `failed to verify assertion signature with cose public key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signatureValid) {
    logAccountRecoveryPasskeyWebauthnSignatureVerificationFailedRequestEvent(
      server,
      accountRecoverySession.userId,
      accountRecoverySession.id
    )

    return { errorCode: "invalid_webauthn_signature" }
  }

  if (!isNextSignCount(credential, webauthnAuthenticator.signCount)) {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  try {
    await setAccountRecoverySessionPasskeyAsVerified(
      server,
      accountRecoverySession.id,
      credential.webauthnCredentialId,
      webauthnAuthenticator.signCount
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to set account recovery session passkey as verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setAccountRecoveryPasskeyNameAction(
  server: ActionServer,
  accountRecoverySessionToken: string,
  passkeyName: string
): Promise<ActionResult<"set_account_recovery_passkey_name">> {
  const validated = await validateActionAccountRecoverySession(server, accountRecoverySessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { accountRecoverySession } = validated

  if (!accountRecoverySession.passkeyVerified) {
    return { errorCode: "passkey_not_verified" }
  }

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" }
  }

  let user

  try {
    user = await getUser(server, accountRecoverySession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to get user: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(server, `failed to check if signin is allowed: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, user.id)) {
    return { errorCode: "account_limit_reached" }
  }

  let passkeyId: string
  let recoveryCodes: string[]
  let session: Session
  let sessionSecret: Uint8Array

  try {
    ;({ passkeyId, recoveryCodes, session, sessionSecret } = await completeAccountRecovery(
      server,
      accountRecoverySession,
      passkeyName
    ))
  } catch (error) {
    if (error instanceof ItemConflictError) {
      return { errorCode: "webauthn_credential_id_already_used" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to complete account recovery: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logAccountRecoveryCompletedRequestEvent(
    server,
    accountRecoverySession.userId,
    accountRecoverySession.id,
    passkeyId,
    session.id
  )

  await sendNotificationEmail(
    server,
    user.emailAddress,
    emailTypeAccountRecoveredNotification,
    server.emails.sendAccountRecoveredNotificationEmail
  )

  await callOnSignin(server, user.id, session.id)

  return {
    values: {
      sessionToken: createSessionToken(session.id, sessionSecret),
      recoveryCodes
    }
  }
}
