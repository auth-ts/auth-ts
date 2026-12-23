import type { ActionResultValues } from "./action_definitions"
import type { ActionResult } from "./actions"
import { type AuthSession, validateActionAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { hashEmailCode } from "./email_code"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import {
  emailTypeTwoFactorRegisteredNotification,
  logActionInternalError,
  logRequestEvent
} from "./logging"
import { hashPhoneCode, isPhoneCodeExpired } from "./phone_code"
import { consumePhoneMessageRateLimit } from "./phone_messages"
import {
  requestEventTwoFactorRegistrationCompleted,
  requestEventTwoFactorRegistrationStarted,
  requestEventTwoFactorRegistrationVerificationFailed
} from "./request_events"
import { resetRateLimit, type Server } from "./server"
import { createSessionToken } from "./session"
import { createTOTPKeyURI, encodeTOTPKey, verifyTOTP } from "./totp"
import { sendTwoFactorEmailCode, sendTwoFactorPhoneCode } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  completeTwoFactorRegistration,
  createTwoFactorRegistrationSession,
  deleteTwoFactorRegistrationSession,
  getTwoFactorRegistrationSessionTOTPKey,
  InvalidTwoFactorRegistrationSessionTokenError,
  issueTwoFactorRegistrationSessionEmailCode,
  issueTwoFactorRegistrationSessionPhoneCode,
  issueTwoFactorRegistrationSessionTOTPKey,
  type TwoFactorRegistrationSession,
  validateTwoFactorRegistrationSessionToken
} from "./two_factor_registration"
import { getUser, type User } from "./user"

export const actionStartTwoFactorRegistration = "start_two_factor_registration"
export const actionCancelTwoFactorRegistration = "cancel_two_factor_registration"
export const actionIssueTwoFactorRegistrationTOTPKey = "issue_two_factor_registration_totp_key"
export const actionIssueTwoFactorRegistrationEmailCode = "issue_two_factor_registration_email_code"
export const actionIssueTwoFactorRegistrationPhoneCode = "issue_two_factor_registration_phone_code"
export const actionVerifyTwoFactorRegistrationTOTP = "verify_two_factor_registration_totp"
export const actionVerifyTwoFactorRegistrationEmailCode =
  "verify_two_factor_registration_email_code"
export const actionVerifyTwoFactorRegistrationPhoneCode =
  "verify_two_factor_registration_phone_code"

async function validateActionTwoFactorRegistrationSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<
  | {
      authSession: AuthSession
      twoFactorRegistrationSession: TwoFactorRegistrationSession
      user: User
    }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_two_factor_registration_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
        | "conflict"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated
  let twoFactorRegistrationSession: TwoFactorRegistrationSession
  let user: User

  try {
    twoFactorRegistrationSession = await validateTwoFactorRegistrationSessionToken(
      server,
      twoFactorRegistrationSessionToken
    )

    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof InvalidTwoFactorRegistrationSessionTokenError) {
      return { errorCode: "invalid_two_factor_registration_session_token" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (twoFactorRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!twoFactorRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { authSession, twoFactorRegistrationSession, user }
}

export async function startTwoFactorRegistrationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_two_factor_registration">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionStartTwoFactorRegistration,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  try {
    const user = await getUser(server, authSession.userId)

    if (user.passkeyOnly) {
      return { errorCode: "passkey_required" }
    }

    if (user.passwordHash === null) {
      return { errorCode: "password_not_set" }
    }

    const {
      twoFactorRegistrationSessionId,
      twoFactorRegistrationSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createTwoFactorRegistrationSession(server, authSession.id)

    logRequestEvent(server, requestEventTwoFactorRegistrationStarted, requestId, clientIPAddress, {
      authSessionId: authSession.id,
      userId: authSession.userId,
      twoFactorRegistrationSessionId,
      identityVerificationSessionId: identityVerificationSession.id
    })

    return {
      values: {
        twoFactorRegistrationSessionToken: createSessionToken(
          twoFactorRegistrationSessionId,
          twoFactorRegistrationSessionSecret
        ),
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSession.id,
          identityVerificationSessionSecret
        )
      }
    }
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartTwoFactorRegistration,
      `failed to create two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export async function cancelTwoFactorRegistrationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"cancel_two_factor_registration">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelTwoFactorRegistration,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  try {
    await deleteTwoFactorRegistrationSession(server, validated.twoFactorRegistrationSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelTwoFactorRegistration,
      `failed to delete two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

function logVerificationFailed(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSession: AuthSession,
  twoFactorRegistrationSessionId: string,
  verificationMethod: TwoFactorMethod
): void {
  logRequestEvent(
    server,
    requestEventTwoFactorRegistrationVerificationFailed,
    requestId,
    clientIPAddress,
    {
      authSessionId: authSession.id,
      userId: authSession.userId,
      twoFactorRegistrationSessionId,
      verificationMethod
    }
  )
}

async function completeRegistration(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSession: AuthSession,
  twoFactorRegistrationSessionId: string,
  user: User,
  twoFactorMethod: TwoFactorMethod,
  totpCredential: { totpKey: Uint8Array; timeStep: number } | null
): Promise<
  | { values: ActionResultValues<"verify_two_factor_registration_totp"> }
  | { errorCode: "conflict" | "unexpected_error" }
> {
  let recoveryCodes: string[] | null

  try {
    recoveryCodes = await completeTwoFactorRegistration(
      server,
      twoFactorRegistrationSessionId,
      user.id,
      twoFactorMethod,
      totpCredential
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to complete two factor registration: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEvent(server, requestEventTwoFactorRegistrationCompleted, requestId, clientIPAddress, {
    authSessionId: authSession.id,
    userId: user.id,
    twoFactorRegistrationSessionId,
    verificationMethod: twoFactorMethod
  })

  const { sendTwoFactorRegisteredNotificationEmail } = server.twoFactorSenders

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionName,
    user.emailAddress,
    emailTypeTwoFactorRegisteredNotification,
    sendTwoFactorRegisteredNotificationEmail &&
      ((emailAddress) => sendTwoFactorRegisteredNotificationEmail(emailAddress, twoFactorMethod))
  )

  return { values: recoveryCodes === null ? {} : { recoveryCodes } }
}

export async function issueTwoFactorRegistrationTOTPKeyAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_totp_key">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueTwoFactorRegistrationTOTPKey,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorRegistrationSession, user } = validated
  let totpKey: Uint8Array

  try {
    totpKey = await issueTwoFactorRegistrationSessionTOTPKey(
      server,
      twoFactorRegistrationSession.id,
      user.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueTwoFactorRegistrationTOTPKey,
      `failed to issue two factor registration session totp key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const accountName = user.emailAddress ?? user.phoneNumber ?? user.displayUsername ?? user.id

  return {
    values: {
      totpKey: encodeTOTPKey(totpKey),
      totpKeyURI: createTOTPKeyURI(server.totp?.issuer ?? "", accountName, totpKey)
    }
  }
}

export async function issueTwoFactorRegistrationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_email_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueTwoFactorRegistrationEmailCode,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorRegistrationSession, user } = validated

  if (user.emailAddress === null) {
    return { errorCode: "email_address_not_set" }
  }

  if (!(await server.userEmailRateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    const emailCode = await issueTwoFactorRegistrationSessionEmailCode(
      server,
      twoFactorRegistrationSession.id,
      user.emailAddress
    )

    await sendTwoFactorEmailCode(server, requestId, clientIPAddress, user.emailAddress, emailCode)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueTwoFactorRegistrationEmailCode,
      `failed to send two factor email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function issueTwoFactorRegistrationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_phone_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueTwoFactorRegistrationPhoneCode,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorRegistrationSession, user } = validated

  if (user.phoneNumber === null) {
    return { errorCode: "phone_number_not_set" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.userPhoneMessageIntervalRateLimit,
      server.userPhoneMessageRateLimit,
      authSession.userId
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  try {
    const phoneCode = await issueTwoFactorRegistrationSessionPhoneCode(
      server,
      twoFactorRegistrationSession.id,
      user.phoneNumber
    )

    await sendTwoFactorPhoneCode(server, requestId, clientIPAddress, user.phoneNumber, phoneCode)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueTwoFactorRegistrationPhoneCode,
      `failed to send two factor phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyTwoFactorRegistrationTOTPAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string,
  totp: string
): Promise<ActionResult<"verify_two_factor_registration_totp">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationTOTP,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorRegistrationSession, user } = validated

  if (!twoFactorRegistrationSession.totpKeyIssued) {
    return { errorCode: "totp_key_not_issued" }
  }

  if (!(await server.userTwoFactorRegistrationCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let totpKey: Uint8Array

  try {
    totpKey = await getTwoFactorRegistrationSessionTOTPKey(
      server,
      twoFactorRegistrationSession.id,
      user.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorRegistrationTOTP,
      `failed to get two factor registration session totp key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const timeStep = verifyTOTP(totpKey, totp)

  if (timeStep === null) {
    logVerificationFailed(
      server,
      requestId,
      clientIPAddress,
      authSession,
      twoFactorRegistrationSession.id,
      "totp"
    )

    return { errorCode: "incorrect_totp" }
  }

  const result = await completeRegistration(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationTOTP,
    authSession,
    twoFactorRegistrationSession.id,
    user,
    "totp",
    { totpKey, timeStep }
  )

  if ("values" in result) {
    await resetRateLimit(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorRegistrationTOTP,
      server.userTwoFactorRegistrationCodeVerificationRateLimit,
      user.id
    )
  }

  return result
}

export async function verifyTwoFactorRegistrationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string,
  emailCode: string
): Promise<ActionResult<"verify_two_factor_registration_email_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationEmailCode,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorRegistrationSession, user } = validated
  const { emailCodeHash, emailCodeSalt } = twoFactorRegistrationSession

  if (emailCodeHash === null || emailCodeSalt === null) {
    return { errorCode: "email_code_not_issued" }
  }

  if (!(await server.userTwoFactorRegistrationCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (!constantTimeCompare(emailCodeHash, await hashEmailCode(server, emailCode, emailCodeSalt))) {
    logVerificationFailed(
      server,
      requestId,
      clientIPAddress,
      authSession,
      twoFactorRegistrationSession.id,
      "email_code"
    )

    return { errorCode: "incorrect_email_code" }
  }

  const result = await completeRegistration(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationEmailCode,
    authSession,
    twoFactorRegistrationSession.id,
    user,
    "email_code",
    null
  )

  if ("values" in result) {
    await resetRateLimit(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorRegistrationEmailCode,
      server.userTwoFactorRegistrationCodeVerificationRateLimit,
      user.id
    )
  }

  return result
}

export async function verifyTwoFactorRegistrationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorRegistrationSessionToken: string,
  phoneCode: string
): Promise<ActionResult<"verify_two_factor_registration_phone_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationPhoneCode,
    authSessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorRegistrationSession, user } = validated
  const { phoneCodeHash, phoneCodeSalt, phoneCodeCreatedAt } = twoFactorRegistrationSession

  if (phoneCodeHash === null || phoneCodeSalt === null || phoneCodeCreatedAt === null) {
    return { errorCode: "phone_code_not_issued" }
  }

  if (!(await server.userTwoFactorRegistrationCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (
    isPhoneCodeExpired(phoneCodeCreatedAt) ||
    !constantTimeCompare(phoneCodeHash, await hashPhoneCode(server, phoneCode, phoneCodeSalt))
  ) {
    logVerificationFailed(
      server,
      requestId,
      clientIPAddress,
      authSession,
      twoFactorRegistrationSession.id,
      "phone_code"
    )

    return { errorCode: "incorrect_phone_code" }
  }

  const result = await completeRegistration(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorRegistrationPhoneCode,
    authSession,
    twoFactorRegistrationSession.id,
    user,
    "phone_code",
    null
  )

  if ("values" in result) {
    await resetRateLimit(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorRegistrationPhoneCode,
      server.userTwoFactorRegistrationCodeVerificationRateLimit,
      user.id
    )
  }

  return result
}
