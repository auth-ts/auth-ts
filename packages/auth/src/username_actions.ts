import { type ActionResult, startPasswordResetAction, signInUserAction } from "./actions"
import { validateActionSession } from "./session"
import { ItemConflictError, ItemNotFoundError, UsernameAlreadySetError } from "./errors"
import { logActionInternalError } from "./logging"
import { startPhoneNumberPasswordResetAction } from "./phone_number_actions"
import { logUsernameUpdatedRequestEvent } from "./request_events"
import type { ActionServer } from "./server"
import {
  checkUserUsernameAvailability,
  getUserByUsername,
  setUserUsername,
  verifyUsernamePattern
} from "./user"

export async function checkUsernameAvailabilityAction(
  server: ActionServer,
  username: string
): Promise<ActionResult<"check_username_availability">> {
  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  try {
    return { values: { available: await checkUserUsernameAvailability(server, username) } }
  } catch (error) {
    logActionInternalError(server, `failed to check user username availability: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }
}

export async function setUsernameAction(
  server: ActionServer,
  sessionToken: string,
  username: string
): Promise<ActionResult<"set_username">> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  if (!verifyUsernamePattern(username)) {
    return { errorCode: "invalid_username" }
  }

  if (!(await server.userSetUsernameRateLimit.consume(session.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    await setUserUsername(server, session.userId, username)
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

    logActionInternalError(server, `failed to set user username: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdatedRequestEvent(server, session.id, session.userId, username)

  return { values: {} }
}

export async function signInWithUsernameAction(
  server: ActionServer,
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

    logActionInternalError(server, `failed to get user by username: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return await signInUserAction(server, user, password)
}

// Sends the code by email if it can, or else by text.
export async function startUsernamePasswordResetAction(
  server: ActionServer,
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

    logActionInternalError(server, `failed to get user by username: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  if (server.passwordResetEmailCode && user.emailAddress !== null) {
    return await startPasswordResetAction(server, user.emailAddress, true)
  }

  if (server.passwordResetPhoneCode && user.phoneNumber !== null) {
    return await startPhoneNumberPasswordResetAction(server, user.phoneNumber, true)
  }

  return { errorCode: "user_not_found" }
}
