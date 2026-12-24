import type { ActionResultValues } from "./action_definitions"
import type { ActionResult } from "./actions"
import { constantTimeCompare } from "./crypto"
import { isAccountLimitReached } from "./device_auth_session"
import { hashEmailCode } from "./email_code"
import { notifySignedIn, sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import { callOnSignin, isSigninAllowed } from "./lifecycle"
import {
  emailTypeRecoveryCodeUsedNotification,
  logActionInternalError,
  logRequestEvent
} from "./logging"
import { hashPhoneCode, isPhoneCodeExpired } from "./phone_code"
import { consumePhoneMessageRateLimit } from "./phone_messages"
import { getUserRecoveryCodeCount } from "./recovery_code"
import { setRememberedDeviceTokenCookie } from "./remembered_device"
import {
  logSignedInRequestEvent,
  requestEventTwoFactorVerificationCompleted,
  requestEventTwoFactorVerificationFailed,
  requestEventTwoFactorVerificationStarted
} from "./request_events"
import { resetRateLimit, type Server } from "./server"
import { createSessionToken } from "./session"
import {
  createSentCodeProof,
  sendTwoFactorEmailCode,
  sendTwoFactorPhoneCode,
  type TwoFactorProof,
  verifyUserRecoveryCode,
  verifyUserTOTP
} from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  completeTwoFactorVerificationForPasswordReset,
  completeTwoFactorVerificationForSignin,
  createTwoFactorVerificationSession,
  deleteTwoFactorVerificationSession,
  InvalidTwoFactorVerificationSessionTokenError,
  issueTwoFactorVerificationSessionEmailCode,
  issueTwoFactorVerificationSessionPhoneCode,
  type TwoFactorVerificationSession,
  validateTwoFactorVerificationSessionToken
} from "./two_factor_verification"
import { getUser, type User } from "./user"

export const actionCancelTwoFactorVerification = "cancel_two_factor_verification"
export const actionIssueTwoFactorVerificationEmailCode = "issue_two_factor_verification_email_code"
export const actionIssueTwoFactorVerificationPhoneCode = "issue_two_factor_verification_phone_code"
export const actionVerifyTwoFactorVerificationEmailCode =
  "verify_two_factor_verification_email_code"
export const actionVerifyTwoFactorVerificationPhoneCode =
  "verify_two_factor_verification_phone_code"
export const actionVerifyTwoFactorVerificationTOTP = "verify_two_factor_verification_totp"
export const actionVerifyTwoFactorVerificationRecoveryCode =
  "verify_two_factor_verification_recovery_code"

type StartedTwoFactorVerification =
  | { errorCode: "two_factor_required"; twoFactorVerificationSessionToken: string }
  | { errorCode: "unexpected_error" }

export async function startTwoFactorVerification(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  userId: string,
  passwordResetSessionId: null
): Promise<StartedTwoFactorVerification>
export async function startTwoFactorVerification(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  userId: string,
  passwordResetSessionId: string
): Promise<StartedTwoFactorVerification | { errorCode: "conflict" }>

export async function startTwoFactorVerification(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  userId: string,
  passwordResetSessionId: string | null
): Promise<StartedTwoFactorVerification | { errorCode: "conflict" }> {
  let twoFactorVerificationSessionId: string
  let twoFactorVerificationSessionSecret: Uint8Array

  try {
    ;({ twoFactorVerificationSessionId, twoFactorVerificationSessionSecret } =
      await createTwoFactorVerificationSession(server, userId, passwordResetSessionId))
  } catch (error) {
    // Another request ended the password reset, for example by changing the email address.
    if (error instanceof ItemNotFoundError && passwordResetSessionId !== null) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to create two factor verification session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEvent(server, requestEventTwoFactorVerificationStarted, requestId, clientIPAddress, {
    userId,
    twoFactorVerificationSessionId,
    ...(passwordResetSessionId !== null && { passwordResetSessionId })
  })

  return {
    errorCode: "two_factor_required",
    twoFactorVerificationSessionToken: createSessionToken(
      twoFactorVerificationSessionId,
      twoFactorVerificationSessionSecret
    )
  }
}

async function validateActionTwoFactorVerificationSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  twoFactorVerificationSessionToken: string
): Promise<
  | { twoFactorVerificationSession: TwoFactorVerificationSession; user: User }
  | { errorCode: "invalid_two_factor_verification_session_token" | "unexpected_error" }
> {
  try {
    const twoFactorVerificationSession = await validateTwoFactorVerificationSessionToken(
      server,
      twoFactorVerificationSessionToken
    )

    const user = await getUser(server, twoFactorVerificationSession.userId)
    return { twoFactorVerificationSession, user }
  } catch (error) {
    if (
      error instanceof InvalidTwoFactorVerificationSessionTokenError ||
      error instanceof ItemNotFoundError
    ) {
      return { errorCode: "invalid_two_factor_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate two factor verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

function getMethodErrorCode(
  { recoveryCodeRequired, twoFactorMethods }: TwoFactorVerificationSession,
  method: TwoFactorMethod
): "recovery_code_required" | "two_factor_method_mismatch" | null {
  if (recoveryCodeRequired) {
    return "recovery_code_required"
  }

  return twoFactorMethods.includes(method) ? null : "two_factor_method_mismatch"
}

function logVerificationFailed(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  { id, userId, passwordResetSessionId }: TwoFactorVerificationSession,
  verificationMethod: string
): void {
  logRequestEvent(server, requestEventTwoFactorVerificationFailed, requestId, clientIPAddress, {
    userId,
    twoFactorVerificationSessionId: id,
    verificationMethod,
    ...(passwordResetSessionId !== null && { passwordResetSessionId })
  })
}

async function completeTwoFactorVerification(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  twoFactorVerificationSession: TwoFactorVerificationSession,
  user: User,
  verificationMethod: string,
  proof: TwoFactorProof,
  rememberDevice: boolean
): Promise<
  | { values: ActionResultValues<"verify_two_factor_verification_totp"> }
  | { errorCode: "account_limit_reached" | "signin_not_allowed" | "conflict" | "unexpected_error" }
> {
  const { id, verifyingAction, passwordResetSessionId } = twoFactorVerificationSession

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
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

  let authSession = null
  let authSessionSecret: Uint8Array | null = null
  let rememberedDeviceToken: string | null = null

  try {
    if (passwordResetSessionId === null) {
      ;({ authSession, authSessionSecret, rememberedDeviceToken } =
        await completeTwoFactorVerificationForSignin(
          server,
          id,
          user.id,
          proof,
          rememberDevice && server.allowRememberDevice
        ))
    } else {
      await completeTwoFactorVerificationForPasswordReset(
        server,
        id,
        passwordResetSessionId,
        user.id,
        proof
      )
    }
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to complete two factor verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEvent(server, requestEventTwoFactorVerificationCompleted, requestId, clientIPAddress, {
    userId: user.id,
    twoFactorVerificationSessionId: id,
    verificationMethod,
    ...(passwordResetSessionId !== null && { passwordResetSessionId })
  })

  if (authSession === null || authSessionSecret === null) {
    return { values: { verifiedAction: verifyingAction } }
  }

  if (rememberedDeviceToken !== null) {
    setRememberedDeviceTokenCookie(server, user.id, rememberedDeviceToken)
  }

  logSignedInRequestEvent(server, requestId, clientIPAddress, user.id, authSession.id)
  await notifySignedIn(server, requestId, clientIPAddress, actionName, user)
  await callOnSignin(server, requestId, clientIPAddress, actionName, user.id, authSession.id)

  return {
    values: {
      verifiedAction: verifyingAction,
      authSessionToken: createSessionToken(authSession.id, authSessionSecret)
    }
  }
}

export async function notifyRecoveryCodeUsed(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  user: User
): Promise<void> {
  const { sendRecoveryCodeUsedNotificationEmail } = server.twoFactorSenders

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionName,
    user.emailAddress,
    emailTypeRecoveryCodeUsedNotification,
    sendRecoveryCodeUsedNotificationEmail &&
      (async (emailAddress) =>
        await sendRecoveryCodeUsedNotificationEmail(
          emailAddress,
          await getUserRecoveryCodeCount(server, user.id)
        ))
  )
}

export async function cancelTwoFactorVerificationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string
): Promise<ActionResult<"cancel_two_factor_verification">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelTwoFactorVerification,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession } = validated

  try {
    await deleteTwoFactorVerificationSession(server, twoFactorVerificationSession)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelTwoFactorVerification,
      `failed to delete two factor verification session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: { cancelledAction: twoFactorVerificationSession.verifyingAction } }
}

export async function issueTwoFactorVerificationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string
): Promise<ActionResult<"issue_two_factor_verification_email_code">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueTwoFactorVerificationEmailCode,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated
  const methodErrorCode = getMethodErrorCode(twoFactorVerificationSession, "email_code")

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (user.emailAddress === null) {
    return { errorCode: "conflict" }
  }

  if (!(await server.userTwoFactorEmailRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  try {
    const emailCode = await issueTwoFactorVerificationSessionEmailCode(
      server,
      twoFactorVerificationSession.id,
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
      actionIssueTwoFactorVerificationEmailCode,
      `failed to send two factor email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function issueTwoFactorVerificationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string
): Promise<ActionResult<"issue_two_factor_verification_phone_code">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueTwoFactorVerificationPhoneCode,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated
  const methodErrorCode = getMethodErrorCode(twoFactorVerificationSession, "phone_code")

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (user.phoneNumber === null) {
    return { errorCode: "conflict" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.userTwoFactorPhoneMessageIntervalRateLimit,
      server.userTwoFactorPhoneMessageRateLimit,
      user.id
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  try {
    const phoneCode = await issueTwoFactorVerificationSessionPhoneCode(
      server,
      twoFactorVerificationSession.id,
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
      actionIssueTwoFactorVerificationPhoneCode,
      `failed to send two factor phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyTwoFactorVerificationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string,
  emailCode: string,
  rememberDevice: boolean
): Promise<ActionResult<"verify_two_factor_verification_email_code">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationEmailCode,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated
  const methodErrorCode = getMethodErrorCode(twoFactorVerificationSession, "email_code")

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  const { emailCodeHash, emailCodeSalt } = twoFactorVerificationSession

  if (emailCodeHash === null || emailCodeSalt === null) {
    return { errorCode: "email_code_not_issued" }
  }

  if (!(await server.userTwoFactorEmailCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (!constantTimeCompare(emailCodeHash, await hashEmailCode(server, emailCode, emailCodeSalt))) {
    logVerificationFailed(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSession,
      "email_code"
    )

    return { errorCode: "incorrect_email_code" }
  }

  return await completeTwoFactorVerification(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationEmailCode,
    twoFactorVerificationSession,
    user,
    "email_code",
    createSentCodeProof(twoFactorVerificationSession.id, "email_code", emailCodeHash),
    rememberDevice
  )
}

export async function verifyTwoFactorVerificationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string,
  phoneCode: string,
  rememberDevice: boolean
): Promise<ActionResult<"verify_two_factor_verification_phone_code">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationPhoneCode,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated
  const methodErrorCode = getMethodErrorCode(twoFactorVerificationSession, "phone_code")

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  const { phoneCodeHash, phoneCodeSalt, phoneCodeCreatedAt } = twoFactorVerificationSession

  if (phoneCodeHash === null || phoneCodeSalt === null || phoneCodeCreatedAt === null) {
    return { errorCode: "phone_code_not_issued" }
  }

  if (!(await server.userTwoFactorCodeVerificationRateLimit.consume(user.id))) {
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
      twoFactorVerificationSession,
      "phone_code"
    )

    return { errorCode: "incorrect_phone_code" }
  }

  const result = await completeTwoFactorVerification(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationPhoneCode,
    twoFactorVerificationSession,
    user,
    "phone_code",
    createSentCodeProof(twoFactorVerificationSession.id, "phone_code", phoneCodeHash),
    rememberDevice
  )

  if ("values" in result) {
    await resetRateLimit(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorVerificationPhoneCode,
      server.userTwoFactorCodeVerificationRateLimit,
      user.id
    )
  }

  return result
}

export async function verifyTwoFactorVerificationTOTPAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string,
  totp: string,
  rememberDevice: boolean
): Promise<ActionResult<"verify_two_factor_verification_totp">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationTOTP,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated
  const methodErrorCode = getMethodErrorCode(twoFactorVerificationSession, "totp")

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userTwoFactorCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let proof: TwoFactorProof | null

  try {
    proof = await verifyUserTOTP(server, user.id, totp)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorVerificationTOTP,
      `failed to verify user totp: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (proof === null) {
    logVerificationFailed(server, requestId, clientIPAddress, twoFactorVerificationSession, "totp")

    return { errorCode: "incorrect_totp" }
  }

  const result = await completeTwoFactorVerification(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationTOTP,
    twoFactorVerificationSession,
    user,
    "totp",
    proof,
    rememberDevice
  )

  if ("values" in result) {
    await resetRateLimit(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorVerificationTOTP,
      server.userTwoFactorCodeVerificationRateLimit,
      user.id
    )
  }

  return result
}

export async function verifyTwoFactorVerificationRecoveryCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  twoFactorVerificationSessionToken: string,
  recoveryCode: string
): Promise<ActionResult<"verify_two_factor_verification_recovery_code">> {
  const validated = await validateActionTwoFactorVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationRecoveryCode,
    twoFactorVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorVerificationSession, user } = validated

  if (!(await server.userRecoveryCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let proof: TwoFactorProof | null

  try {
    proof = await verifyUserRecoveryCode(server, user.id, recoveryCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorVerificationRecoveryCode,
      `failed to verify user recovery code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (proof === null) {
    logVerificationFailed(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSession,
      "recovery_code"
    )

    return { errorCode: "incorrect_recovery_code" }
  }

  const result = await completeTwoFactorVerification(
    server,
    requestId,
    clientIPAddress,
    actionVerifyTwoFactorVerificationRecoveryCode,
    twoFactorVerificationSession,
    user,
    "recovery_code",
    proof,
    false
  )

  if ("values" in result) {
    await notifyRecoveryCodeUsed(
      server,
      requestId,
      clientIPAddress,
      actionVerifyTwoFactorVerificationRecoveryCode,
      user
    )
  }

  return result
}
