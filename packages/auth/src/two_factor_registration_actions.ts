import type { ActionResultValues } from "./action_definitions"
import type { ActionResult } from "./actions"
import { type Session, validateActionSession } from "./session"
import { constantTimeCompare } from "./crypto"
import { hashEmailCode } from "./email_code"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import {
  emailTypeTwoFactorRegisteredNotification,
  logActionInternalError,
  logActionEvent
} from "./logging"
import { hashPhoneCode, isPhoneCodeExpired } from "./phone_code"
import { consumePhoneMessageRateLimit } from "./phone_messages"
import {
  requestEventTwoFactorRegistrationCompleted,
  requestEventTwoFactorRegistrationStarted,
  requestEventTwoFactorRegistrationVerificationFailed
} from "./request_events"
import { resetRateLimit, type ActionServer } from "./server"
import { createSessionToken } from "./session_token"
import { createTOTPKeyURI, encodeTOTPKey, type TOTPCredential, verifyTOTP } from "./totp"
import { sendTwoFactorEmailCode, sendTwoFactorPhoneCode } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  completeTwoFactorRegistration,
  createTwoFactorRegistrationSession,
  deleteTwoFactorRegistrationSession,
  getTwoFactorRegistrationSessionTOTPCredential,
  InvalidTwoFactorRegistrationSessionTokenError,
  issueTwoFactorRegistrationSessionEmailCode,
  issueTwoFactorRegistrationSessionPhoneCode,
  issueTwoFactorRegistrationSessionTOTPKey,
  type TwoFactorRegistrationSession,
  validateTwoFactorRegistrationSessionToken,
  type VerifiedTOTP
} from "./two_factor_registration"
import { getUser, type User } from "./user"

async function validateActionTwoFactorRegistrationSession(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<
  | {
      session: Session
      twoFactorRegistrationSession: TwoFactorRegistrationSession
      user: User
    }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_two_factor_registration_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
        | "conflict"
    }
> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated
  let twoFactorRegistrationSession: TwoFactorRegistrationSession
  let user: User

  try {
    twoFactorRegistrationSession = await validateTwoFactorRegistrationSessionToken(
      server,
      twoFactorRegistrationSessionToken
    )

    user = await getUser(server, session.userId)
  } catch (error) {
    if (error instanceof InvalidTwoFactorRegistrationSessionTokenError) {
      return { errorCode: "invalid_two_factor_registration_session_token" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to validate two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (twoFactorRegistrationSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!twoFactorRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { session, twoFactorRegistrationSession, user }
}

export async function startTwoFactorRegistrationAction(
  server: ActionServer,
  sessionToken: string
): Promise<ActionResult<"start_two_factor_registration">> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  try {
    const user = await getUser(server, session.userId)

    if (user.passkeyOnly) {
      return { errorCode: "passkey_required" }
    }

    if (user.passwordHash === null) {
      return { errorCode: "password_not_set" }
    }

    const {
      twoFactorRegistrationSessionId,
      twoFactorRegistrationSessionSecret,
      identityVerificationSessionId,
      identityVerificationSessionSecret
    } = await createTwoFactorRegistrationSession(server, session.id)

    logActionEvent(server, requestEventTwoFactorRegistrationStarted, {
      sessionId: session.id,
      userId: session.userId,
      twoFactorRegistrationSessionId,
      identityVerificationSessionId
    })

    return {
      values: {
        twoFactorRegistrationSessionToken: createSessionToken(
          twoFactorRegistrationSessionId,
          twoFactorRegistrationSessionSecret
        ),
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSessionId,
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
      `failed to create two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export async function cancelTwoFactorRegistrationAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"cancel_two_factor_registration">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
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
      `failed to delete two factor registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

function logVerificationFailed(
  server: ActionServer,
  session: Session,
  twoFactorRegistrationSessionId: string,
  verificationMethod: TwoFactorMethod
): void {
  logActionEvent(server, requestEventTwoFactorRegistrationVerificationFailed, {
    sessionId: session.id,
    userId: session.userId,
    twoFactorRegistrationSessionId,
    verificationMethod
  })
}

async function completeRegistration(
  server: ActionServer,
  session: Session,
  twoFactorRegistrationSessionId: string,
  user: User,
  twoFactorMethod: TwoFactorMethod,
  verifiedTOTP: VerifiedTOTP | null,
  codeHash: Uint8Array | null = null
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
      verifiedTOTP,
      codeHash
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to complete two factor registration: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logActionEvent(server, requestEventTwoFactorRegistrationCompleted, {
    sessionId: session.id,
    userId: user.id,
    twoFactorRegistrationSessionId,
    verificationMethod: twoFactorMethod
  })

  const notifications = server.twoFactorNotifications

  await sendNotificationEmail(
    server,
    user.emailAddress,
    emailTypeTwoFactorRegisteredNotification,
    notifications.sendTwoFactorRegisteredNotificationEmail &&
      (async (emailAddress) =>
        await notifications.sendTwoFactorRegisteredNotificationEmail?.(
          emailAddress,
          twoFactorMethod
        ))
  )

  return { values: recoveryCodes === null ? {} : { recoveryCodes } }
}

export async function issueTwoFactorRegistrationTOTPKeyAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_totp_key">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { twoFactorRegistrationSession, user } = validated
  const issuer = server.totp?.issuer

  // Checked first, because authenticator apps save a missing name for good.
  if (issuer === undefined) {
    logActionInternalError(server, "password.twoFactor.totp.issuer is not set")
    return { errorCode: "unexpected_error" }
  }

  let totpCredential: TOTPCredential

  try {
    totpCredential = await issueTwoFactorRegistrationSessionTOTPKey(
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
      `failed to issue two factor registration session totp key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const accountName = user.emailAddress ?? user.phoneNumber ?? user.displayUsername ?? user.id

  return {
    values: {
      totpKey: encodeTOTPKey(totpCredential.key),
      totpAlgorithm: totpCredential.algorithm,
      totpKeyURI: createTOTPKeyURI(issuer, accountName, totpCredential)
    }
  }
}

export async function issueTwoFactorRegistrationEmailCodeAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_email_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorRegistrationSession, user } = validated

  if (user.emailAddress === null) {
    return { errorCode: "email_address_not_set" }
  }

  if (!(await server.userEmailRateLimit.consume(session.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    const emailCode = await issueTwoFactorRegistrationSessionEmailCode(
      server,
      twoFactorRegistrationSession.id,
      user.emailAddress
    )

    await sendTwoFactorEmailCode(server, user.emailAddress, emailCode)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to send two factor email code: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function issueTwoFactorRegistrationPhoneCodeAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string
): Promise<ActionResult<"issue_two_factor_registration_phone_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorRegistrationSession, user } = validated

  if (user.phoneNumber === null) {
    return { errorCode: "phone_number_not_set" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      server.userPhoneMessageIntervalRateLimit,
      server.userPhoneMessageRateLimit,
      session.userId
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

    await sendTwoFactorPhoneCode(server, user.phoneNumber, phoneCode)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to send two factor phone code: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyTwoFactorRegistrationTOTPAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string,
  totp: string
): Promise<ActionResult<"verify_two_factor_registration_totp">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorRegistrationSession, user } = validated

  if (!twoFactorRegistrationSession.totpKeyIssued) {
    return { errorCode: "totp_key_not_issued" }
  }

  if (!(await server.userTwoFactorRegistrationCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let totpCredential: TOTPCredential
  let encryptedTOTPKey: Uint8Array

  try {
    ;({ totpCredential, encryptedTOTPKey } = await getTwoFactorRegistrationSessionTOTPCredential(
      server,
      twoFactorRegistrationSession.id,
      user.id
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to get two factor registration session totp key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const timeStep = verifyTOTP(totpCredential, totp)

  if (timeStep === null) {
    logVerificationFailed(server, session, twoFactorRegistrationSession.id, "totp")

    return { errorCode: "incorrect_totp" }
  }

  const result = await completeRegistration(
    server,
    session,
    twoFactorRegistrationSession.id,
    user,
    "totp",
    { totpCredential, encryptedTOTPKey, timeStep }
  )

  if ("values" in result) {
    await resetRateLimit(server, server.userTwoFactorRegistrationCodeVerificationRateLimit, user.id)
  }

  return result
}

export async function verifyTwoFactorRegistrationEmailCodeAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string,
  emailCode: string
): Promise<ActionResult<"verify_two_factor_registration_email_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorRegistrationSession, user } = validated
  const { emailCodeHash, emailCodeSalt } = twoFactorRegistrationSession

  if (emailCodeHash === null || emailCodeSalt === null) {
    return { errorCode: "email_code_not_issued" }
  }

  if (!(await server.userTwoFactorRegistrationEmailCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (!constantTimeCompare(emailCodeHash, await hashEmailCode(server, emailCode, emailCodeSalt))) {
    logVerificationFailed(server, session, twoFactorRegistrationSession.id, "email_code")

    return { errorCode: "incorrect_email_code" }
  }

  return await completeRegistration(
    server,
    session,
    twoFactorRegistrationSession.id,
    user,
    "email_code",
    null,
    emailCodeHash
  )
}

export async function verifyTwoFactorRegistrationPhoneCodeAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorRegistrationSessionToken: string,
  phoneCode: string
): Promise<ActionResult<"verify_two_factor_registration_phone_code">> {
  const validated = await validateActionTwoFactorRegistrationSession(
    server,
    sessionToken,
    twoFactorRegistrationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorRegistrationSession, user } = validated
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
    logVerificationFailed(server, session, twoFactorRegistrationSession.id, "phone_code")

    return { errorCode: "incorrect_phone_code" }
  }

  const result = await completeRegistration(
    server,
    session,
    twoFactorRegistrationSession.id,
    user,
    "phone_code",
    null,
    phoneCodeHash
  )

  if ("values" in result) {
    await resetRateLimit(server, server.userTwoFactorRegistrationCodeVerificationRateLimit, user.id)
  }

  return result
}
