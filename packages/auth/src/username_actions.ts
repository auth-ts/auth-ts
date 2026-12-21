import {
  type ActionResult,
  actionSignIn,
  actionStartPasswordReset,
  startPasswordResetAction
} from "./actions"
import {
  type AuthSession,
  InvalidAuthSessionTokenError,
  createAuthSession,
  validateAuthSessionToken
} from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { sendSignedInNotificationEmail } from "./emails"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { emailTypeSignedInNotification, logActionInternalError, logRequestEmail } from "./logging"
import { startPhoneNumberPasswordResetAction } from "./phone_number_actions"
import {
  logSignedInRequestEvent,
  logSigninPasswordVerificationFailedRequestEvent,
  logUsernameUpdatedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session"
import {
  checkUserUsernameAvailability,
  getUserByUsername,
  hashUserPassword,
  setUserUsername,
  type User,
  verifyUsernamePattern
} from "./user"

export const actionCheckUsernameAvailability = "check_username_availability"
export const actionSetUsername = "set_username"

export async function checkUsernameAvailabilityAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  username: string
): Promise<ActionResult<"check_username_availability">> {
  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  try {
    return { values: { available: await checkUserUsernameAvailability(server, username) } }
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCheckUsernameAvailability,
      `failed to check user username availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export async function setUsernameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  username: string
): Promise<ActionResult<"set_username">> {
  let authSession: AuthSession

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
      actionSetUsername,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  if (!(await server.userSetUsernameRateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    await setUserUsername(server, authSession.userId, username)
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
      actionSetUsername,
      `failed to set user username: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdatedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    username
  )

  return { values: {} }
}

export async function signInWithUsernameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  username: string,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  let user

  try {
    user = await getUserByUsername(server, username)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to get user by username: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return await signInUserAction(server, requestId, clientIPAddress, user, password)
}

// Sends the code by email if it can, or else by text.
export async function startUsernamePasswordResetAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  username: string
): Promise<ActionResult<"start_password_reset">> {
  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  let user

  try {
    user = await getUserByUsername(server, username)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to get user by username: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (server.passwordResetEmailCode && user.emailAddress !== null) {
    return await startPasswordResetAction(
      server,
      requestId,
      clientIPAddress,
      user.emailAddress,
      true
    )
  }

  if (server.passwordResetPhoneCode && user.phoneNumber !== null) {
    return await startPhoneNumberPasswordResetAction(
      server,
      requestId,
      clientIPAddress,
      user.phoneNumber,
      true
    )
  }

  return { errorCode: "user_not_found" }
}

// The part of sign_in that is the same for phone numbers and usernames.
export async function signInUserAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  user: User,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await createAuthSession(server, user.id))
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to create session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignedInRequestEvent(server, requestId, clientIPAddress, user.id, authSession.id)

  if (user.emailAddress !== null) {
    try {
      await sendSignedInNotificationEmail(server, user.emailAddress)

      if (server.emails.sendSignedInNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypeSignedInNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSignIn,
        `failed to send signed in email: ${String(error)}`
      )
    }
  }

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}
