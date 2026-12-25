import { endDeletedDeviceSessions } from "./device_session"
import {
  getIdentityVerificationMethodErrorCode,
  identityVerificationSessionVerifyingActionSessionDeletion
} from "./identity_verification"
import type { ActionResult } from "./actions"
import { getSession, InvalidSessionTokenError, validateSessionToken } from "./session"
import {
  completeSessionDeletion,
  createSessionDeletionSession,
  deleteSessionDeletionSession,
  InvalidSessionDeletionSessionTokenError,
  setSessionDeletionSessionAsUserIdentityVerified,
  validateSessionDeletionSessionToken
} from "./session_deletion"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import { logActionInternalError } from "./logging"
import {
  logSessionDeletionCompletedRequestEvent,
  logSessionDeletionStartedRequestEvent,
  logSessionDeletionUserPasswordVerificationFailedRequestEvent,
  logSessionDeletionUserPasswordVerifiedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session_token"
import { getUser, hashUserPassword } from "./user"

export const actionStartSessionDeletion = "start_session_deletion"
export const actionCancelSessionDeletion = "cancel_session_deletion"
export const actionVerifySessionDeletionUserPassword = "verify_session_deletion_user_password"
export const actionConfirmSessionDeletion = "confirm_session_deletion"

export async function startSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  // Null for every session of the user except this one.
  targetSessionId: string | null
): Promise<ActionResult<"start_session_deletion">> {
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
      actionStartSessionDeletion,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (targetSessionId !== null) {
    let targetSession

    try {
      targetSession = await getSession(server, targetSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "session_not_found" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionStartSessionDeletion,
        `failed to get session: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    // The current session is ended with sign_out.
    if (targetSession.userId !== session.userId || targetSession.id === session.id) {
      return { errorCode: "session_not_found" }
    }
  }

  let sessionDeletionSession
  let sessionDeletionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      sessionDeletionSession,
      sessionDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createSessionDeletionSession(server, session.id, targetSessionId))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSessionDeletion,
      `failed to create session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSessionDeletionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    sessionDeletionSession.id,
    targetSessionId,
    server.identityVerification ? identityVerificationSession.id : null
  )

  const sessionDeletionSessionToken = createSessionToken(
    sessionDeletionSession.id,
    sessionDeletionSessionSecret
  )

  if (!server.identityVerification) {
    return { values: { sessionDeletionSessionToken } }
  }

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { sessionDeletionSessionToken, identityVerificationSessionToken } }
}

export async function cancelSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  sessionDeletionSessionToken: string,
  sessionDeletionSessionId: string
): Promise<ActionResult<"cancel_session_deletion">> {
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
      actionCancelSessionDeletion,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let sessionDeletionSession

  try {
    sessionDeletionSession = await validateSessionDeletionSessionToken(
      server,
      sessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelSessionDeletion,
      `failed to validate session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (sessionDeletionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (sessionDeletionSession.id !== sessionDeletionSessionId) {
    return { errorCode: "conflict" }
  }

  if (!sessionDeletionSession.identityVerified && server.identityVerification) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deleteSessionDeletionSession(server, sessionDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelSessionDeletion,
      `failed to delete session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifySessionDeletionUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  sessionDeletionSessionToken: string,
  password: string
): Promise<ActionResult<"verify_session_deletion_user_password">> {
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
      actionVerifySessionDeletionUserPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let sessionDeletionSession

  try {
    sessionDeletionSession = await validateSessionDeletionSessionToken(
      server,
      sessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySessionDeletionUserPassword,
      `failed to validate session deletion session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (sessionDeletionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  if (sessionDeletionSession.identityVerified) {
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
      actionVerifySessionDeletionUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionSessionDeletion,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logSessionDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      session.id,
      session.userId,
      sessionDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logSessionDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      session.id,
      session.userId,
      sessionDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  try {
    await setSessionDeletionSessionAsUserIdentityVerified(server, sessionDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySessionDeletionUserPassword,
      `failed to set session deletion session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSessionDeletionUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    sessionDeletionSession.id
  )

  return { values: {} }
}

export async function confirmSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  sessionDeletionSessionToken: string,
  sessionDeletionSessionId: string
): Promise<ActionResult<"confirm_session_deletion">> {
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
      actionConfirmSessionDeletion,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let sessionDeletionSession

  try {
    sessionDeletionSession = await validateSessionDeletionSessionToken(
      server,
      sessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmSessionDeletion,
      `failed to validate session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (sessionDeletionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (sessionDeletionSession.id !== sessionDeletionSessionId) {
    return { errorCode: "conflict" }
  }

  if (!sessionDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await completeSessionDeletion(server, sessionDeletionSession, session.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmSessionDeletion,
      `failed to complete session deletion: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSessionDeletionCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    sessionDeletionSession.id,
    sessionDeletionSession.targetSessionId
  )

  await endDeletedDeviceSessions(server, requestId, clientIPAddress, actionConfirmSessionDeletion)

  return { values: {} }
}
