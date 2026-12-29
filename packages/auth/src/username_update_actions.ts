import type { ActionResult } from "./actions"
import { type Session, validateActionSession } from "./session"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  identityVerificationSessionVerifyingActionUsernameUpdate,
  verifyActionUserPassword
} from "./identity_verification"
import { logActionInternalError } from "./logging"
import {
  logUsernameRemovalCompletedRequestEvent,
  logUsernameUpdateCompletedRequestEvent,
  logUsernameUpdateStartedRequestEvent,
  logUsernameUpdateUserPasswordVerificationFailedRequestEvent,
  logUsernameUpdateUserPasswordVerifiedRequestEvent
} from "./request_events"
import type { ActionServer } from "./server"
import { createSessionToken } from "./session_token"
import { getUser, verifyUsernamePattern } from "./user"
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

async function validateActionUsernameUpdateSession(
  server: ActionServer,
  sessionToken: string,
  usernameUpdateSessionToken: string
): Promise<
  | { session: Session; usernameUpdateSession: UsernameUpdateSession }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_username_update_session_token"
        | "unexpected_error"
        | "session_mismatch"
    }
> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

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

    logActionInternalError(server, `failed to validate username update session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  if (usernameUpdateSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  return { session, usernameUpdateSession }
}

export async function startUsernameUpdateAction(
  server: ActionServer,
  sessionToken: string
): Promise<ActionResult<"start_username_update">> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  let user

  try {
    user = await getUser(server, session.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to get user: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  // A first username is set with set_username.
  if (user.username === null) {
    return { errorCode: "username_not_set" }
  }

  let usernameUpdateSessionId: string
  let usernameUpdateSessionSecret: Uint8Array
  let identityVerificationSessionId: string | null
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      usernameUpdateSessionId,
      usernameUpdateSessionSecret,
      identityVerificationSessionId,
      identityVerificationSessionSecret
    } = await createUsernameUpdateSession(
      server,
      session.id,
      user.displayUsername ?? user.username
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to create username update session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdateStartedRequestEvent(
    server,
    session.id,
    session.userId,
    usernameUpdateSessionId,
    identityVerificationSessionId
  )

  return {
    values: {
      usernameUpdateSessionToken: createSessionToken(
        usernameUpdateSessionId,
        usernameUpdateSessionSecret
      ),
      ...(identityVerificationSessionId !== null && {
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSessionId,
          identityVerificationSessionSecret
        )
      })
    }
  }
}

export async function cancelUsernameUpdateAction(
  server: ActionServer,
  sessionToken: string,
  usernameUpdateSessionToken: string
): Promise<ActionResult<"cancel_username_update">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    sessionToken,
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

    logActionInternalError(server, `failed to delete username update session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyUsernameUpdateUserPasswordAction(
  server: ActionServer,
  sessionToken: string,
  usernameUpdateSessionToken: string,
  password: string
): Promise<ActionResult<"verify_username_update_user_password">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    sessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, usernameUpdateSession } = validated

  if (usernameUpdateSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  const errorCode = await verifyActionUserPassword(
    server,
    session.userId,
    identityVerificationSessionVerifyingActionUsernameUpdate,
    password
  )

  if (errorCode === "incorrect_password") {
    logUsernameUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      session.id,
      session.userId,
      usernameUpdateSession.id
    )
  }

  if (errorCode !== null) {
    return { errorCode }
  }

  try {
    await setUsernameUpdateSessionAsUserIdentityVerified(server, usernameUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to set username update session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdateUserPasswordVerifiedRequestEvent(
    server,
    session.id,
    session.userId,
    usernameUpdateSession.id
  )

  return { values: {} }
}

export async function setUsernameUpdateNewUsernameAction(
  server: ActionServer,
  sessionToken: string,
  usernameUpdateSessionToken: string,
  newUsername: string | null
): Promise<ActionResult<"set_username_update_new_username">> {
  const validated = await validateActionUsernameUpdateSession(
    server,
    sessionToken,
    usernameUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, usernameUpdateSession } = validated

  if (!usernameUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (newUsername === null) {
    let user

    try {
      user = await getUser(server, session.userId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(server, `failed to get user: ${String(error)}`)
      return { errorCode: "unexpected_error" }
    }

    if (user.username === null) {
      return { errorCode: "username_not_set" }
    }

    try {
      await completeUsernameRemoval(server, usernameUpdateSession.id, session.userId)
    } catch (error) {
      if (error instanceof LastSigninMethodError) {
        return { errorCode: "last_signin_method" }
      }

      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(server, `failed to complete username removal: ${String(error)}`)
      return { errorCode: "unexpected_error" }
    }

    logUsernameRemovalCompletedRequestEvent(
      server,
      session.id,
      session.userId,
      usernameUpdateSession.id
    )

    return { values: {} }
  }

  if (!verifyUsernamePattern(newUsername)) {
    return { errorCode: "invalid_username" }
  }

  if (!(await server.userSetUsernameRateLimit.consume(session.userId))) {
    return { errorCode: "rate_limited" }
  }

  try {
    await completeUsernameUpdate(server, usernameUpdateSession.id, session.userId, newUsername)
  } catch (error) {
    if (error instanceof ItemConflictError) {
      return { errorCode: "username_already_used" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to complete username update: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logUsernameUpdateCompletedRequestEvent(
    server,
    session.id,
    session.userId,
    usernameUpdateSession.id,
    newUsername
  )

  return { values: {} }
}
