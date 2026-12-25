import { endDeletedDeviceSessions } from "./device_session"
import type { ActionResult } from "./actions"
import { type Session, validateActionSession } from "./session"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError } from "./errors"
import { emailTypePasskeyOnlyUpdatedNotification, logActionInternalError } from "./logging"
import { getUserPasskeyCount, setPasskeyName, verifyPasskeyNamePattern } from "./passkey"
import {
  completePasskeyOnlyUpdate,
  createPasskeyOnlyUpdateSession,
  deletePasskeyOnlyUpdateSession,
  InvalidPasskeyOnlyUpdateSessionTokenError,
  type PasskeyOnlyUpdateSession,
  validatePasskeyOnlyUpdateSessionToken
} from "./passkey_only_update"
import { getUserRecoveryCodeCount } from "./recovery_code"
import {
  logPasskeyOnlyUpdateCompletedRequestEvent,
  logPasskeyOnlyUpdateStartedRequestEvent,
  logPasskeyRenamedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session_token"
import { getUser } from "./user"

export const actionRenamePasskey = "rename_passkey"
export const actionStartPasskeyOnlyUpdate = "start_passkey_only_update"
export const actionCancelPasskeyOnlyUpdate = "cancel_passkey_only_update"
export const actionConfirmPasskeyOnlyUpdate = "confirm_passkey_only_update"

export async function renamePasskeyAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  passkeyId: string,
  passkeyName: string
): Promise<ActionResult<"rename_passkey">> {
  const validated = await validateActionSession(
    server,
    requestId,
    clientIPAddress,
    actionRenamePasskey,
    sessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" }
  }

  try {
    await setPasskeyName(server, passkeyId, session.userId, passkeyName)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionRenamePasskey,
      `failed to set passkey name: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyRenamedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    passkeyId
  )

  return { values: {} }
}

async function validateActionPasskeyOnlyUpdateSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  sessionToken: string,
  passkeyOnlyUpdateSessionToken: string
): Promise<
  | { session: Session; passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_passkey_only_update_session_token"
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

  let passkeyOnlyUpdateSession

  try {
    passkeyOnlyUpdateSession = await validatePasskeyOnlyUpdateSessionToken(
      server,
      passkeyOnlyUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyOnlyUpdateSessionTokenError) {
      return { errorCode: "invalid_passkey_only_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate passkey only update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyOnlyUpdateSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyOnlyUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { session, passkeyOnlyUpdateSession }
}

export async function startPasskeyOnlyUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  passkeyOnly: boolean
): Promise<ActionResult<"start_passkey_only_update">> {
  const validated = await validateActionSession(
    server,
    requestId,
    clientIPAddress,
    actionStartPasskeyOnlyUpdate,
    sessionToken
  )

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

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyOnlyUpdate,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly === passkeyOnly) {
    return { errorCode: "conflict" }
  }

  if (passkeyOnly) {
    let userPasskeyCount: number
    let userRecoveryCodeCount: number

    try {
      userPasskeyCount = await getUserPasskeyCount(server, session.userId)
      userRecoveryCodeCount = await getUserRecoveryCodeCount(server, session.userId)
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionStartPasskeyOnlyUpdate,
        `failed to get user passkey and recovery code counts: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (userPasskeyCount < 1) {
      return { errorCode: "passkey_not_found" }
    }

    if (userRecoveryCodeCount < 1) {
      return { errorCode: "recovery_codes_not_set" }
    }
  }

  let passkeyOnlyUpdateSession
  let passkeyOnlyUpdateSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      passkeyOnlyUpdateSession,
      passkeyOnlyUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createPasskeyOnlyUpdateSession(server, session.id, passkeyOnly))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyOnlyUpdate,
      `failed to create passkey only update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyOnlyUpdateStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    passkeyOnlyUpdateSession.id,
    passkeyOnly,
    identityVerificationSession.id
  )

  return {
    values: {
      passkeyOnlyUpdateSessionToken: createSessionToken(
        passkeyOnlyUpdateSession.id,
        passkeyOnlyUpdateSessionSecret
      ),
      identityVerificationSessionToken: createSessionToken(
        identityVerificationSession.id,
        identityVerificationSessionSecret
      )
    }
  }
}

export async function cancelPasskeyOnlyUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  passkeyOnlyUpdateSessionToken: string
): Promise<ActionResult<"cancel_passkey_only_update">> {
  const validated = await validateActionPasskeyOnlyUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelPasskeyOnlyUpdate,
    sessionToken,
    passkeyOnlyUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { passkeyOnlyUpdateSession } = validated

  try {
    await deletePasskeyOnlyUpdateSession(server, passkeyOnlyUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyOnlyUpdate,
      `failed to delete passkey only update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmPasskeyOnlyUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  sessionToken: string,
  passkeyOnlyUpdateSessionToken: string
): Promise<ActionResult<"confirm_passkey_only_update">> {
  const validated = await validateActionPasskeyOnlyUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmPasskeyOnlyUpdate,
    sessionToken,
    passkeyOnlyUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { session, passkeyOnlyUpdateSession } = validated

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
      actionConfirmPasskeyOnlyUpdate,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const { passkeyOnly } = passkeyOnlyUpdateSession

  if (passkeyOnly) {
    let userPasskeyCount: number
    let userRecoveryCodeCount: number

    try {
      userPasskeyCount = await getUserPasskeyCount(server, session.userId)
      userRecoveryCodeCount = await getUserRecoveryCodeCount(server, session.userId)
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionConfirmPasskeyOnlyUpdate,
        `failed to get user passkey and recovery code counts: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (userPasskeyCount < 1) {
      return { errorCode: "passkey_not_found" }
    }

    if (userRecoveryCodeCount < 1) {
      return { errorCode: "recovery_codes_not_set" }
    }
  }

  try {
    await completePasskeyOnlyUpdate(
      server,
      passkeyOnlyUpdateSession.id,
      session.id,
      session.userId,
      passkeyOnly
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyOnlyUpdate,
      `failed to complete passkey only update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyOnlyUpdateCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    session.id,
    session.userId,
    passkeyOnlyUpdateSession.id,
    passkeyOnly
  )

  // Turning it off doesn't end any sessions.
  if (passkeyOnly) {
    await endDeletedDeviceSessions(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyOnlyUpdate
    )
  }

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionConfirmPasskeyOnlyUpdate,
    user.emailAddress,
    emailTypePasskeyOnlyUpdatedNotification,
    server.emails.sendPasskeyOnlyUpdatedNotificationEmail &&
      ((emailAddress) =>
        server.emails.sendPasskeyOnlyUpdatedNotificationEmail!(emailAddress, passkeyOnly))
  )

  return { values: {} }
}
