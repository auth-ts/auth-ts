import type { ActionResult } from "./actions"
import { type Session, validateActionSession } from "./session"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import { emailTypeRecoveryCodesGeneratedNotification, logActionInternalError } from "./logging"
import {
  completeRecoveryCodeGeneration,
  createRecoveryCodeGenerationSession,
  deleteRecoveryCodeGenerationSession,
  InvalidRecoveryCodeGenerationSessionTokenError,
  type RecoveryCodeGenerationSession,
  validateRecoveryCodeGenerationSessionToken
} from "./recovery_code_generation"
import {
  logRecoveryCodeGenerationCompletedRequestEvent,
  logRecoveryCodeGenerationStartedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session_token"
import { getUser } from "./user"

export const actionStartRecoveryCodeGeneration = "start_recovery_code_generation"
export const actionCancelRecoveryCodeGeneration = "cancel_recovery_code_generation"
export const actionConfirmRecoveryCodeGeneration = "confirm_recovery_code_generation"

async function validateActionRecoveryCodeGenerationSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  sessionToken: string,
  recoveryCodeGenerationSessionToken: string
): Promise<
  | { session: Session; recoveryCodeGenerationSession: RecoveryCodeGenerationSession }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_recovery_code_generation_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
    }
> {
  const validated = await validateActionSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    sessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  let recoveryCodeGenerationSession

  try {
    recoveryCodeGenerationSession = await validateRecoveryCodeGenerationSessionToken(
      server,
      recoveryCodeGenerationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidRecoveryCodeGenerationSessionTokenError) {
      return { errorCode: "invalid_recovery_code_generation_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate recovery code generation session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (recoveryCodeGenerationSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!recoveryCodeGenerationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { session, recoveryCodeGenerationSession }
}

export async function startRecoveryCodeGenerationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string
): Promise<ActionResult<"start_recovery_code_generation">> {
  const validated = await validateActionSession(
    server,
    requestId,
    clientIPAddress,
    actionStartRecoveryCodeGeneration,
    sessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  // The codes have nothing to replace yet.
  if (!server.passkeyOnly) {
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
        actionStartRecoveryCodeGeneration,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (!user.twoFactorEnabled) {
      return { errorCode: "two_factor_not_set" }
    }
  }

  let recoveryCodeGenerationSession
  let recoveryCodeGenerationSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      recoveryCodeGenerationSession,
      recoveryCodeGenerationSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createRecoveryCodeGenerationSession(server, session.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartRecoveryCodeGeneration,
      `failed to create recovery code generation session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRecoveryCodeGenerationStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    recoveryCodeGenerationSession.id,
    identityVerificationSession.id
  )

  return {
    values: {
      recoveryCodeGenerationSessionToken: createSessionToken(
        recoveryCodeGenerationSession.id,
        recoveryCodeGenerationSessionSecret
      ),
      identityVerificationSessionToken: createSessionToken(
        identityVerificationSession.id,
        identityVerificationSessionSecret
      )
    }
  }
}

export async function cancelRecoveryCodeGenerationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  recoveryCodeGenerationSessionToken: string
): Promise<ActionResult<"cancel_recovery_code_generation">> {
  const validated = await validateActionRecoveryCodeGenerationSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelRecoveryCodeGeneration,
    sessionToken,
    recoveryCodeGenerationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { recoveryCodeGenerationSession } = validated

  try {
    await deleteRecoveryCodeGenerationSession(server, recoveryCodeGenerationSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelRecoveryCodeGeneration,
      `failed to delete recovery code generation session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmRecoveryCodeGenerationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  recoveryCodeGenerationSessionToken: string
): Promise<ActionResult<"confirm_recovery_code_generation">> {
  const validated = await validateActionRecoveryCodeGenerationSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmRecoveryCodeGeneration,
    sessionToken,
    recoveryCodeGenerationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, recoveryCodeGenerationSession } = validated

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
      actionConfirmRecoveryCodeGeneration,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let recoveryCodes: string[]

  try {
    recoveryCodes = await completeRecoveryCodeGeneration(
      server,
      recoveryCodeGenerationSession.id,
      session.userId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmRecoveryCodeGeneration,
      `failed to complete recovery code generation: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRecoveryCodeGenerationCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    recoveryCodeGenerationSession.id
  )

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionConfirmRecoveryCodeGeneration,
    user.emailAddress,
    emailTypeRecoveryCodesGeneratedNotification,
    server.emails.sendRecoveryCodesGeneratedNotificationEmail
  )

  return { values: { recoveryCodes } }
}
