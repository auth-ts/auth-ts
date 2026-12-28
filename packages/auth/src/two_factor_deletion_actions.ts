import type { ActionResult } from "./actions"
import { type Session, validateActionSession } from "./session"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import {
  emailTypeTwoFactorDeletedNotification,
  logActionInternalError,
  logRequestEvent
} from "./logging"
import {
  requestEventTwoFactorDeletionCompleted,
  requestEventTwoFactorDeletionStarted
} from "./request_events"
import type { ActionServer } from "./server"
import { createSessionToken } from "./session_token"
import { getUserTwoFactorMethods } from "./two_factor"
import {
  completeTwoFactorDeletion,
  createTwoFactorDeletionSession,
  deleteTwoFactorDeletionSession,
  InvalidTwoFactorDeletionSessionTokenError,
  type TwoFactorDeletionSession,
  validateTwoFactorDeletionSessionToken
} from "./two_factor_deletion"
import { getUser, type User } from "./user"

async function validateActionTwoFactorDeletionSession(
  server: ActionServer,
  sessionToken: string,
  twoFactorDeletionSessionToken: string
): Promise<
  | {
      session: Session
      twoFactorDeletionSession: TwoFactorDeletionSession
      user: User
    }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_two_factor_deletion_session_token"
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
  let twoFactorDeletionSession: TwoFactorDeletionSession
  let user: User

  try {
    twoFactorDeletionSession = await validateTwoFactorDeletionSessionToken(
      server,
      twoFactorDeletionSessionToken
    )

    user = await getUser(server, session.userId)
  } catch (error) {
    if (error instanceof InvalidTwoFactorDeletionSessionTokenError) {
      return { errorCode: "invalid_two_factor_deletion_session_token" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to validate two factor deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (twoFactorDeletionSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!twoFactorDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { session, twoFactorDeletionSession, user }
}

export async function startTwoFactorDeletionAction(
  server: ActionServer,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  twoFactorMethod: string
): Promise<ActionResult<"start_two_factor_deletion">> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  try {
    const twoFactorMethods = await getUserTwoFactorMethods(server, session.userId)
    const deletedMethod = twoFactorMethods.find((method) => method === twoFactorMethod)

    if (deletedMethod === undefined) {
      return { errorCode: "two_factor_not_set" }
    }

    const {
      twoFactorDeletionSessionId,
      twoFactorDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createTwoFactorDeletionSession(server, session.id, deletedMethod)

    logRequestEvent(server, requestEventTwoFactorDeletionStarted, requestId, clientIPAddress, {
      sessionId: session.id,
      userId: session.userId,
      twoFactorDeletionSessionId,
      identityVerificationSessionId: identityVerificationSession.id
    })

    return {
      values: {
        twoFactorDeletionSessionToken: createSessionToken(
          twoFactorDeletionSessionId,
          twoFactorDeletionSessionSecret
        ),
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSession.id,
          identityVerificationSessionSecret
        )
      }
    }
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to create two factor deletion session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }
}

export async function cancelTwoFactorDeletionAction(
  server: ActionServer,
  sessionToken: string,
  twoFactorDeletionSessionToken: string
): Promise<ActionResult<"cancel_two_factor_deletion">> {
  const validated = await validateActionTwoFactorDeletionSession(
    server,
    sessionToken,
    twoFactorDeletionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  try {
    await deleteTwoFactorDeletionSession(server, validated.twoFactorDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to delete two factor deletion session: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmTwoFactorDeletionAction(
  server: ActionServer,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  twoFactorDeletionSessionToken: string
): Promise<ActionResult<"confirm_two_factor_deletion">> {
  const validated = await validateActionTwoFactorDeletionSession(
    server,
    sessionToken,
    twoFactorDeletionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, twoFactorDeletionSession, user } = validated

  const { twoFactorMethod } = twoFactorDeletionSession
  let twoFactorEnabled: boolean

  try {
    ;({ twoFactorEnabled } = await completeTwoFactorDeletion(
      server,
      twoFactorDeletionSession.id,
      user.id,
      twoFactorMethod
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(server, `failed to complete two factor deletion: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logRequestEvent(server, requestEventTwoFactorDeletionCompleted, requestId, clientIPAddress, {
    sessionId: session.id,
    userId: user.id,
    twoFactorDeletionSessionId: twoFactorDeletionSession.id
  })

  const notifications = server.twoFactorNotifications

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    user.emailAddress,
    emailTypeTwoFactorDeletedNotification,
    notifications.sendTwoFactorDeletedNotificationEmail &&
      (async (emailAddress) =>
        await notifications.sendTwoFactorDeletedNotificationEmail?.(
          emailAddress,
          twoFactorMethod,
          twoFactorEnabled
        ))
  )

  return { values: {} }
}
