import {
  type ActionResult,
  actionSignIn,
  actionStartPasswordReset,
  startPasswordResetAction
} from "./actions"
import {
  type AuthSession,
  InvalidAuthSessionTokenError,
  validateAuthSessionToken
} from "./auth_session"
import { ItemConflictError, ItemNotFoundError, UsernameAlreadySetError } from "./errors"
import { logActionInternalError } from "./logging"
import { signInUserAction, startPhoneNumberPasswordResetAction } from "./phone_number_actions"
import { logUsernameUpdatedRequestEvent } from "./request_events"
import type { Server } from "./server"
import {
  checkUserUsernameAvailability,
  getUserByUsername,
  setUserUsername,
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

    if (error instanceof UsernameAlreadySetError) {
      return { errorCode: "username_already_set" }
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

  const phoneNumberAvailable = server.passwordResetPhoneCode && user.phoneNumber !== null

  // The address that receives the second step can't also reset the password.
  if (
    server.passwordResetEmailCode &&
    user.emailAddress !== null &&
    !(user.twoFactorMethod === "email_code" && phoneNumberAvailable)
  ) {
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
