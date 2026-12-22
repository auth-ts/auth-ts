import type { ActionResult } from "./actions"
import type { AuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  identityVerificationSessionVerifyingActionUsernameUpdate,
  isIdentityVerificationMethodAllowed
} from "./identity_verification"
import { logActionInternalError } from "./logging"
import { validateActionAuthSession } from "./oauth_actions"
import {
  logUsernameRemovalCompletedRequestEvent,
  logUsernameUpdateCompletedRequestEvent,
  logUsernameUpdateStartedRequestEvent,
  logUsernameUpdateUserPasswordVerificationFailedRequestEvent,
  logUsernameUpdateUserPasswordVerifiedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session"
import { checkOtherSigninMethod } from "./signin_method"
import { getUser, hashUserPassword, verifyUsernamePattern } from "./user"
import {
  completeUsernameRemoval,
  completeUsernameUpdate,
  createUsernameUpdateSession,
  deleteUsernameUpdateSession,
  InvalidUsernameUpdateSessionTokenError,
  setUsernameUpdateSessionAsUserIdentityVerified,
  type UsernameUpdateSession,
  validateUsernameUpdateSessionToken
} from "./username_update"

export const actionStartUsernameUpdate = "start_username_update"
export const actionCancelUsernameUpdate = "cancel_username_update"
export const actionVerifyUsernameUpdateUserPassword = "verify_username_update_user_password"
export const actionSetUsernameUpdateNewUsername = "set_username_update_new_username"
export const actionConfirmUsernameRemoval = "confirm_username_removal"

async function validateActionUsernameUpdateSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  usernameUpdateSessionToken: string
): Promise<
  | { authSession: AuthSession; usernameUpdateSession: UsernameUpdateSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_username_update_session_token"
        | "unexpected_error"
        | "session_mismatch"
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

  let usernameUpdateSession

  try {
    usernameUpdateSession = await validateUsernameUpdateSessionToken(
      server,
      usernameUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidUsernameUpdateSessionTokenError) {
      return { errorCode: "invalid_username_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate username update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (usernameUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  return { authSession, usernameUpdateSession }
}

export async function startUsernameUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  removal: boolean
): Promise<ActionResult<"start_username_update">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionStartUsernameUpdate,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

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
      actionStartUsernameUpdate,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  // A first username is set with set_username.
  if (user.username === null) {
    return { errorCode: "username_not_set" }
  }

  if (removal) {
    let otherSigninMethodAvailable: boolean

    try {
      otherSigninMethodAvailable = await checkOtherSigninMethod(server, authSession.userId, {
        username: true
      })
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionStartUsernameUpdate,
        `failed to check other signin method: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (!otherSigninMethodAvailable) {
      return { errorCode: "last_signin_method" }
    }
  }

  let usernameUpdateSession
  let usernameUpdateSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      usernameUpdateSession,
      usernameUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createUsernameUpdateSession(server, authSession.id, removal))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartUsernameUpdate,
      `failed to create username update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdateStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    usernameUpdateSession.id,
    server.identityVerification ? identityVerificationSession.id : null
  )

  return {
    values: {
      usernameUpdateSessionToken: createSessionToken(
        usernameUpdateSession.id,
        usernameUpdateSessionSecret
      ),
      ...(server.identityVerification && {
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSession.id,
          identityVerificationSessionSecret
        )
      })
    }
  }
}

export async function cancelUsernameUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  usernameUpdateSessionToken: string
): Promise<ActionResult<"cancel_username_update">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelUsernameUpdate,
    authSessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { usernameUpdateSession } = validated

  try {
    await deleteUsernameUpdateSession(server, usernameUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelUsernameUpdate,
      `failed to delete username update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyUsernameUpdateUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  usernameUpdateSessionToken: string,
  password: string
): Promise<ActionResult<"verify_username_update_user_password">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyUsernameUpdateUserPassword,
    authSessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, usernameUpdateSession } = validated

  if (usernameUpdateSession.identityVerified) {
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
      actionVerifyUsernameUpdateUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !isIdentityVerificationMethodAllowed(
      user,
      identityVerificationSessionVerifyingActionUsernameUpdate,
      "password"
    )
  ) {
    return { errorCode: "passkey_required" }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logUsernameUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      usernameUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logUsernameUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      usernameUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  logUsernameUpdateUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    usernameUpdateSession.id
  )

  try {
    await setUsernameUpdateSessionAsUserIdentityVerified(server, usernameUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyUsernameUpdateUserPassword,
      `failed to set username update session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setUsernameUpdateNewUsernameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  usernameUpdateSessionToken: string,
  newUsername: string
): Promise<ActionResult<"set_username_update_new_username">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionSetUsernameUpdateNewUsername,
    authSessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, usernameUpdateSession } = validated

  if (!usernameUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (usernameUpdateSession.removal) {
    return { errorCode: "conflict" }
  }

  if (!verifyUsernamePattern(newUsername)) {
    return { errorCode: "invalid_username" }
  }

  if (!(await server.userSetUsernameRateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    await completeUsernameUpdate(server, usernameUpdateSession.id, authSession.userId, newUsername)
  } catch (error) {
    if (error instanceof ItemConflictError) {
      return { errorCode: "username_already_used" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetUsernameUpdateNewUsername,
      `failed to complete username update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdateCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    usernameUpdateSession.id,
    newUsername
  )

  return { values: {} }
}

export async function confirmUsernameRemovalAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  usernameUpdateSessionToken: string
): Promise<ActionResult<"confirm_username_removal">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmUsernameRemoval,
    authSessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, usernameUpdateSession } = validated

  if (!usernameUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (!usernameUpdateSession.removal) {
    return { errorCode: "conflict" }
  }

  try {
    await completeUsernameRemoval(server, usernameUpdateSession.id, authSession.userId)
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmUsernameRemoval,
      `failed to complete username removal: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logUsernameRemovalCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    usernameUpdateSession.id
  )

  return { values: {} }
}
