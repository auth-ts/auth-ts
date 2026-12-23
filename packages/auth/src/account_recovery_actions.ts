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
import type { AuthSession } from "./auth_session"
import { isAccountLimitReached } from "./device_auth_session"
import { sendNotificationEmail } from "./emails"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { callOnSignin, isSigninAllowed } from "./lifecycle"
import { emailTypeAccountRecoveredNotification, logActionInternalError } from "./logging"
import { checkPasskeyWebauthnCredentialIdAvailability, verifyPasskeyNamePattern } from "./passkey"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { getRecoveryCodeUserId, verifyRecoveryCodePattern } from "./recovery_code"
import {
  logAccountRecoveryCompletedRequestEvent,
  logAccountRecoveryPasskeyWebauthnSignatureVerificationFailedRequestEvent,
  logAccountRecoveryCodeVerificationFailedRequestEvent,
  logAccountRecoveryStartedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session"
import { getUser } from "./user"
import {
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

export const actionStartAccountRecovery = "start_account_recovery"
export const actionCancelAccountRecovery = "cancel_account_recovery"
export const actionSetAccountRecoveryPasskeyWebauthnCredential =
  "set_account_recovery_passkey_webauthn_credential"
export const actionVerifyAccountRecoveryPasskeyWebauthnSignature =
  "verify_account_recovery_passkey_webauthn_signature"
export const actionSetAccountRecoveryPasskeyName = "set_account_recovery_passkey_name"

async function validateActionAccountRecoverySession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate account recovery session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export async function startAccountRecoveryAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  recoveryCode: string
): Promise<ActionResult<"start_account_recovery">> {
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
    logAccountRecoveryCodeVerificationFailedRequestEvent(server, requestId, clientIPAddress)
    return { errorCode: "incorrect_recovery_code" }
  }

  let user

  try {
    user = await getUser(server, await getRecoveryCodeUserId(server, recoveryCode))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      logAccountRecoveryCodeVerificationFailedRequestEvent(server, requestId, clientIPAddress)

      return { errorCode: "incorrect_recovery_code" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAccountRecovery,
      `failed to get recovery code user: ${String(error)}`
    )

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
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAccountRecovery,
      `failed to check if signin is allowed: ${String(error)}`
    )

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
      user.id,
      recoveryCode
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "incorrect_recovery_code" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAccountRecovery,
      `failed to create account recovery session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAccountRecoveryStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    user.id,
    accountRecoverySession.id
  )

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
  server: Server,
  requestId: string,
  clientIPAddress: string,
  accountRecoverySessionToken: string
): Promise<ActionResult<"cancel_account_recovery">> {
  const validated = await validateActionAccountRecoverySession(
    server,
    requestId,
    clientIPAddress,
    actionCancelAccountRecovery,
    accountRecoverySessionToken
  )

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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAccountRecovery,
      `failed to delete account recovery session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setAccountRecoveryPasskeyWebauthnCredentialAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  accountRecoverySessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array
): Promise<ActionResult<"set_account_recovery_passkey_webauthn_credential">> {
  const validated = await validateActionAccountRecoverySession(
    server,
    requestId,
    clientIPAddress,
    actionSetAccountRecoveryPasskeyWebauthnCredential,
    accountRecoverySessionToken
  )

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

  const attestedCredential = webauthnAuthenticator.attestedCredential!

  let webauthnCredentialIdAvailable: boolean

  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      attestedCredential.credentialId
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetAccountRecoveryPasskeyWebauthnCredential,
      `failed to check passkey webauthn credential id availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  try {
    await setAccountRecoverySessionPasskeyWebauthnCredential(
      server,
      accountRecoverySession.id,
      accountRecoverySession.passkeyRegistrationChallenge,
      attestedCredential.credentialId,
      attestedCredential.cosePublicKey,
      attestedCredential.aaguid
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetAccountRecoveryPasskeyWebauthnCredential,
      `failed to set account recovery session passkey webauthn credential: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyAccountRecoveryPasskeyWebauthnSignatureAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  accountRecoverySessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array,
  webauthnSignature: Uint8Array
): Promise<ActionResult<"verify_account_recovery_passkey_webauthn_signature">> {
  const validated = await validateActionAccountRecoverySession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyAccountRecoveryPasskeyWebauthnSignature,
    accountRecoverySessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { accountRecoverySession } = validated

  if (accountRecoverySession.passkeyVerified) {
    return { errorCode: "passkey_already_verified" }
  }

  if (
    accountRecoverySession.passkeyWebauthnCredentialId === null ||
    accountRecoverySession.passkeyCOSEPublicKey === null
  ) {
    return { errorCode: "webauthn_credential_not_set" }
  }

  try {
    validatePasskeyVerificationWebauthnAuthenticator(
      server,
      parseAuthenticatorData(webauthnAuthenticatorData)
    )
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
      accountRecoverySession.passkeyCOSEPublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountRecoveryPasskeyWebauthnSignature,
      `failed to verify assertion signature with cose public key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signatureValid) {
    logAccountRecoveryPasskeyWebauthnSignatureVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      accountRecoverySession.userId,
      accountRecoverySession.id
    )

    return { errorCode: "invalid_webauthn_signature" }
  }

  try {
    await setAccountRecoverySessionPasskeyAsVerified(
      server,
      accountRecoverySession.id,
      accountRecoverySession.passkeyWebauthnCredentialId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountRecoveryPasskeyWebauthnSignature,
      `failed to set account recovery session passkey as verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setAccountRecoveryPasskeyNameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  accountRecoverySessionToken: string,
  passkeyName: string
): Promise<ActionResult<"set_account_recovery_passkey_name">> {
  const validated = await validateActionAccountRecoverySession(
    server,
    requestId,
    clientIPAddress,
    actionSetAccountRecoveryPasskeyName,
    accountRecoverySessionToken
  )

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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetAccountRecoveryPasskeyName,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetAccountRecoveryPasskeyName,
      `failed to check if signin is allowed: ${String(error)}`
    )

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
  let authSession: AuthSession
  let authSessionSecret: Uint8Array

  try {
    ;({ passkeyId, recoveryCodes, authSession, authSessionSecret } = await completeAccountRecovery(
      server,
      accountRecoverySession.id,
      accountRecoverySession.userId,
      passkeyName
    ))
  } catch (error) {
    if (error instanceof ItemConflictError) {
      return { errorCode: "webauthn_credential_id_already_used" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetAccountRecoveryPasskeyName,
      `failed to complete account recovery: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAccountRecoveryCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    accountRecoverySession.userId,
    accountRecoverySession.id,
    passkeyId,
    authSession.id
  )

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionSetAccountRecoveryPasskeyName,
    user.emailAddress,
    emailTypeAccountRecoveredNotification,
    server.emails.sendAccountRecoveredNotificationEmail
  )

  await callOnSignin(
    server,
    requestId,
    clientIPAddress,
    actionSetAccountRecoveryPasskeyName,
    user.id,
    authSession.id
  )

  return {
    values: {
      authSessionToken: createSessionToken(authSession.id, authSessionSecret),
      recoveryCodes
    }
  }
}
