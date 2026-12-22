import {
  getIdentityVerificationMethodErrorCode,
  identityVerificationSessionVerifyingActionAuthSessionDeletion
} from "./identity_verification"
import type { ActionResult } from "./actions"
import {
  getAuthSession,
  InvalidAuthSessionTokenError,
  validateAuthSessionToken
} from "./auth_session"
import {
  completeAuthSessionDeletion,
  createAuthSessionDeletionSession,
  deleteAuthSessionDeletionSession,
  InvalidAuthSessionDeletionSessionTokenError,
  setAuthSessionDeletionSessionAsUserIdentityVerified,
  validateAuthSessionDeletionSessionToken
} from "./auth_session_deletion"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import { logActionInternalError } from "./logging"
import {
  logAuthSessionDeletionCompletedRequestEvent,
  logAuthSessionDeletionStartedRequestEvent,
  logAuthSessionDeletionUserPasswordVerificationFailedRequestEvent,
  logAuthSessionDeletionUserPasswordVerifiedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session"
import { getUser, hashUserPassword } from "./user"

export const actionStartAuthSessionDeletion = "start_auth_session_deletion"
export const actionCancelAuthSessionDeletion = "cancel_auth_session_deletion"
export const actionVerifyAuthSessionDeletionUserPassword =
  "verify_auth_session_deletion_user_password"
export const actionConfirmAuthSessionDeletion = "confirm_auth_session_deletion"

export async function startAuthSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  // Null for every session of the user except this one.
  targetAuthSessionId: string | null
): Promise<ActionResult<"start_auth_session_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAuthSessionDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (targetAuthSessionId !== null) {
    let targetAuthSession

    try {
      targetAuthSession = await getAuthSession(server, targetAuthSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "auth_session_not_found" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionStartAuthSessionDeletion,
        `failed to get auth session: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    // The current session is ended with sign_out.
    if (
      targetAuthSession.userId !== authSession.userId ||
      targetAuthSession.id === authSession.id
    ) {
      return { errorCode: "auth_session_not_found" }
    }
  }

  let authSessionDeletionSession
  let authSessionDeletionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      authSessionDeletionSession,
      authSessionDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createAuthSessionDeletionSession(server, authSession.id, targetAuthSessionId))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAuthSessionDeletion,
      `failed to create auth session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAuthSessionDeletionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    authSessionDeletionSession.id,
    targetAuthSessionId,
    server.identityVerification ? identityVerificationSession.id : null
  )

  const authSessionDeletionSessionToken = createSessionToken(
    authSessionDeletionSession.id,
    authSessionDeletionSessionSecret
  )

  if (!server.identityVerification) {
    return { values: { authSessionDeletionSessionToken } }
  }

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { authSessionDeletionSessionToken, identityVerificationSessionToken } }
}

export async function cancelAuthSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  authSessionDeletionSessionToken: string,
  authSessionDeletionSessionId: string
): Promise<ActionResult<"cancel_auth_session_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAuthSessionDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let authSessionDeletionSession

  try {
    authSessionDeletionSession = await validateAuthSessionDeletionSessionToken(
      server,
      authSessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAuthSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_auth_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAuthSessionDeletion,
      `failed to validate auth session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (authSessionDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (authSessionDeletionSession.id !== authSessionDeletionSessionId) {
    return { errorCode: "conflict" }
  }

  if (!authSessionDeletionSession.identityVerified && server.identityVerification) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deleteAuthSessionDeletionSession(server, authSessionDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAuthSessionDeletion,
      `failed to delete auth session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyAuthSessionDeletionUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  authSessionDeletionSessionToken: string,
  password: string
): Promise<ActionResult<"verify_auth_session_deletion_user_password">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAuthSessionDeletionUserPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let authSessionDeletionSession

  try {
    authSessionDeletionSession = await validateAuthSessionDeletionSessionToken(
      server,
      authSessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAuthSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_auth_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAuthSessionDeletionUserPassword,
      `failed to validate auth session deletion session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (authSessionDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (authSessionDeletionSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAuthSessionDeletionUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionAuthSessionDeletion,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logAuthSessionDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      authSessionDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logAuthSessionDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      authSessionDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  try {
    await setAuthSessionDeletionSessionAsUserIdentityVerified(server, authSessionDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAuthSessionDeletionUserPassword,
      `failed to set auth session deletion session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAuthSessionDeletionUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    authSessionDeletionSession.id
  )

  return { values: {} }
}

export async function confirmAuthSessionDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  authSessionDeletionSessionToken: string,
  authSessionDeletionSessionId: string
): Promise<ActionResult<"confirm_auth_session_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAuthSessionDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let authSessionDeletionSession

  try {
    authSessionDeletionSession = await validateAuthSessionDeletionSessionToken(
      server,
      authSessionDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAuthSessionDeletionSessionTokenError) {
      return { errorCode: "invalid_auth_session_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAuthSessionDeletion,
      `failed to validate auth session deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (authSessionDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (authSessionDeletionSession.id !== authSessionDeletionSessionId) {
    return { errorCode: "conflict" }
  }

  if (!authSessionDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await completeAuthSessionDeletion(server, authSessionDeletionSession.id, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAuthSessionDeletion,
      `failed to complete auth session deletion: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAuthSessionDeletionCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    authSessionDeletionSession.id,
    authSessionDeletionSession.targetAuthSessionId
  )

  return { values: {} }
}
