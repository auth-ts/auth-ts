import type { ActionResult } from "./actions"
import { type AuthSession, validateActionAuthSession } from "./auth_session"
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
import type { Server } from "./server"
import { createSessionToken } from "./session"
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

export const actionStartTwoFactorDeletion = "start_two_factor_deletion"
export const actionCancelTwoFactorDeletion = "cancel_two_factor_deletion"
export const actionConfirmTwoFactorDeletion = "confirm_two_factor_deletion"

async function validateActionTwoFactorDeletionSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  twoFactorDeletionSessionToken: string,
  twoFactorDeletionSessionId: string
): Promise<
  | {
      authSession: AuthSession
      twoFactorDeletionSession: TwoFactorDeletionSession
      user: User
    }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_two_factor_deletion_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
        | "conflict"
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
  let twoFactorDeletionSession: TwoFactorDeletionSession
  let user: User

  try {
    twoFactorDeletionSession = await validateTwoFactorDeletionSessionToken(
      server,
      twoFactorDeletionSessionToken
    )

    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof InvalidTwoFactorDeletionSessionTokenError) {
      return { errorCode: "invalid_two_factor_deletion_session_token" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate two factor deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (twoFactorDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  // Another tab started a new one, so this isn't what the user was asked about.
  if (twoFactorDeletionSession.id !== twoFactorDeletionSessionId) {
    return { errorCode: "conflict" }
  }

  if (!twoFactorDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { authSession, twoFactorDeletionSession, user }
}

export async function startTwoFactorDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorMethod: string
): Promise<ActionResult<"start_two_factor_deletion">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionStartTwoFactorDeletion,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  try {
    const twoFactorMethods = await getUserTwoFactorMethods(server, authSession.userId)
    const deletedMethod = twoFactorMethods.find((method) => method === twoFactorMethod)

    if (deletedMethod === undefined) {
      return { errorCode: "two_factor_not_set" }
    }

    const {
      twoFactorDeletionSessionId,
      twoFactorDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createTwoFactorDeletionSession(
      server,
      authSession.id,
      authSession.userId,
      deletedMethod
    )

    logRequestEvent(server, requestEventTwoFactorDeletionStarted, requestId, clientIPAddress, {
      authSessionId: authSession.id,
      userId: authSession.userId,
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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartTwoFactorDeletion,
      `failed to create two factor deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export async function cancelTwoFactorDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorDeletionSessionToken: string,
  twoFactorDeletionSessionId: string
): Promise<ActionResult<"cancel_two_factor_deletion">> {
  const validated = await validateActionTwoFactorDeletionSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelTwoFactorDeletion,
    authSessionToken,
    twoFactorDeletionSessionToken,
    twoFactorDeletionSessionId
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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelTwoFactorDeletion,
      `failed to delete two factor deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmTwoFactorDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  twoFactorDeletionSessionToken: string,
  twoFactorDeletionSessionId: string
): Promise<ActionResult<"confirm_two_factor_deletion">> {
  const validated = await validateActionTwoFactorDeletionSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmTwoFactorDeletion,
    authSessionToken,
    twoFactorDeletionSessionToken,
    twoFactorDeletionSessionId
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, twoFactorDeletionSession, user } = validated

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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmTwoFactorDeletion,
      `failed to complete two factor deletion: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEvent(server, requestEventTwoFactorDeletionCompleted, requestId, clientIPAddress, {
    authSessionId: authSession.id,
    userId: user.id,
    twoFactorDeletionSessionId: twoFactorDeletionSession.id
  })

  const { sendTwoFactorDeletedNotificationEmail } = server.twoFactorSenders

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionConfirmTwoFactorDeletion,
    user.emailAddress,
    emailTypeTwoFactorDeletedNotification,
    sendTwoFactorDeletedNotificationEmail &&
      (async (emailAddress) =>
        await sendTwoFactorDeletedNotificationEmail(
          emailAddress,
          twoFactorMethod,
          twoFactorEnabled
        ))
  )

  return { values: {} }
}
