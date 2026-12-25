import type { ActionResult } from "./actions"
import {
  deleteApplicationActionSession,
  InvalidApplicationActionSessionTokenError,
  setApplicationActionSessionAsUserIdentityVerified,
  validateApplicationActionSessionToken
} from "./application_action"
import { InvalidSessionTokenError, validateSessionToken } from "./session"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  getIdentityVerificationMethodErrorCode,
  identityVerificationSessionVerifyingActionApplicationAction
} from "./identity_verification"
import { logActionInternalError } from "./logging"
import {
  logApplicationActionUserPasswordVerificationFailedRequestEvent,
  logApplicationActionUserPasswordVerifiedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { getUser, hashUserPassword } from "./user"

export const actionCancelApplicationAction = "cancel_application_action"
export const actionVerifyApplicationActionUserPassword = "verify_application_action_user_password"

export async function cancelApplicationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  applicationActionSessionToken: string,
  operationId: string
): Promise<ActionResult<"cancel_application_action">> {
  let session

  try {
    session = await validateSessionToken(server, sessionToken)
  } catch (error) {
    if (error instanceof InvalidSessionTokenError) {
      return { errorCode: "invalid_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelApplicationAction,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let applicationActionSession

  try {
    applicationActionSession = await validateApplicationActionSessionToken(
      server,
      applicationActionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidApplicationActionSessionTokenError) {
      return { errorCode: "invalid_application_action_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelApplicationAction,
      `failed to validate application action session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (applicationActionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (applicationActionSession.operationId !== operationId) {
    return { errorCode: "conflict" }
  }

  try {
    await deleteApplicationActionSession(server, applicationActionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelApplicationAction,
      `failed to delete application action session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyApplicationActionUserPassword(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  applicationActionSessionToken: string,
  operationId: string,
  password: string
): Promise<ActionResult<"verify_application_action_user_password">> {
  let session

  try {
    session = await validateSessionToken(server, sessionToken)
  } catch (error) {
    if (error instanceof InvalidSessionTokenError) {
      return { errorCode: "invalid_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyApplicationActionUserPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let applicationActionSession

  try {
    applicationActionSession = await validateApplicationActionSessionToken(
      server,
      applicationActionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidApplicationActionSessionTokenError) {
      return { errorCode: "invalid_application_action_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyApplicationActionUserPassword,
      `failed to validate application action session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (applicationActionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so the user didn't enter their password for it.
  if (applicationActionSession.operationId !== operationId) {
    return { errorCode: "conflict" }
  }

  if (applicationActionSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  let user

  try {
    user = await getUser(server, session.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyApplicationActionUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionApplicationAction,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logApplicationActionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      session.id,
      session.userId,
      applicationActionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logApplicationActionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      session.id,
      session.userId,
      applicationActionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  try {
    await setApplicationActionSessionAsUserIdentityVerified(server, applicationActionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyApplicationActionUserPassword,
      `failed to set application action session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logApplicationActionUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    applicationActionSession.id
  )

  return { values: {} }
}
