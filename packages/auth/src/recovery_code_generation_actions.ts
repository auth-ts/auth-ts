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
import type { ActionServer } from "./server"
import { createSessionToken } from "./session_token"
import { getUser } from "./user"

async function validateActionRecoveryCodeGenerationSession(
  server: ActionServer,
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
  const validated = await validateActionSession(server, sessionToken)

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
  server: ActionServer,
  sessionToken: string
): Promise<ActionResult<"start_recovery_code_generation">> {
  const validated = await validateActionSession(server, sessionToken)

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

      logActionInternalError(server, `failed to get user: ${String(error)}`)
      return { errorCode: "unexpected_error" }
    }

    if (!user.twoFactorEnabled) {
      return { errorCode: "two_factor_not_set" }
    }
  }

  let recoveryCodeGenerationSessionId: string
  let recoveryCodeGenerationSessionSecret: Uint8Array
  let identityVerificationSessionId: string
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      recoveryCodeGenerationSessionId,
      recoveryCodeGenerationSessionSecret,
      identityVerificationSessionId,
      identityVerificationSessionSecret
    } = await createRecoveryCodeGenerationSession(server, session.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      `failed to create recovery code generation session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRecoveryCodeGenerationStartedRequestEvent(
    server,
    session.id,
    session.userId,
    recoveryCodeGenerationSessionId,
    identityVerificationSessionId
  )

  return {
    values: {
      recoveryCodeGenerationSessionToken: createSessionToken(
        recoveryCodeGenerationSessionId,
        recoveryCodeGenerationSessionSecret
      ),
      identityVerificationSessionToken: createSessionToken(
        identityVerificationSessionId,
        identityVerificationSessionSecret
      )
    }
  }
}

export async function cancelRecoveryCodeGenerationAction(
  server: ActionServer,
  sessionToken: string,
  recoveryCodeGenerationSessionToken: string
): Promise<ActionResult<"cancel_recovery_code_generation">> {
  const validated = await validateActionRecoveryCodeGenerationSession(
    server,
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
      `failed to delete recovery code generation session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmRecoveryCodeGenerationAction(
  server: ActionServer,
  sessionToken: string,
  recoveryCodeGenerationSessionToken: string
): Promise<ActionResult<"confirm_recovery_code_generation">> {
  const validated = await validateActionRecoveryCodeGenerationSession(
    server,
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

    logActionInternalError(server, `failed to get user: ${String(error)}`)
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

    logActionInternalError(server, `failed to complete recovery code generation: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  logRecoveryCodeGenerationCompletedRequestEvent(
    server,
    session.id,
    session.userId,
    recoveryCodeGenerationSession.id
  )

  await sendNotificationEmail(
    server,
    user.emailAddress,
    emailTypeRecoveryCodesGeneratedNotification,
    server.emails.sendRecoveryCodesGeneratedNotificationEmail
  )

  return { values: { recoveryCodes } }
}
