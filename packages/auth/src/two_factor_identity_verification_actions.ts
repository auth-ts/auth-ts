import type { VerifyingAction } from "./action_definitions"
import type { ActionResult } from "./actions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  getIdentityVerificationMethodErrorCode,
  type IdentityVerificationSession,
  InvalidIdentityVerificationSessionTokenError,
  setIdentityVerificationSessionUserPasswordAsVerified,
  validateIdentityVerificationSessionToken
} from "./identity_verification"
import { logActionInternalError } from "./logging"
import { validateActionAuthSession } from "./oauth_actions"
import { verifyRecoveryCodePattern } from "./recovery_code"
import {
  logIdentityVerificationTwoFactorRequestEvent,
  requestEventIdentityVerificationRecoveryCodeVerificationCompleted,
  requestEventIdentityVerificationRecoveryCodeVerificationFailed,
  requestEventIdentityVerificationTOTPVerificationCompleted,
  requestEventIdentityVerificationTOTPVerificationFailed,
  requestEventIdentityVerificationUserPasswordVerificationFailed,
  requestEventIdentityVerificationUserPasswordVerified
} from "./request_events"
import type { Server } from "./server"
import {
  completeIdentityVerificationWithTwoFactor,
  type TwoFactorProof,
  verifyUserRecoveryCode,
  verifyUserTOTP
} from "./two_factor"
import { notifyRecoveryCodeUsed } from "./two_factor_verification_actions"
import { getUser, hashUserPassword, type User } from "./user"

export const actionVerifyIdentityVerificationUserPassword =
  "verify_identity_verification_user_password"
export const actionVerifyIdentityVerificationTOTP = "verify_identity_verification_totp"
export const actionVerifyIdentityVerificationRecoveryCode =
  "verify_identity_verification_recovery_code"

async function validateActionIdentityVerificationSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<
  | { identityVerificationSession: IdentityVerificationSession; user: User }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_identity_verification_session_token"
        | "unexpected_error"
        | "session_mismatch"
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

  try {
    const identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )

    if (identityVerificationSession.authSessionId !== authSession.id) {
      return { errorCode: "session_mismatch" }
    }

    const user = await getUser(server, authSession.userId)
    return { identityVerificationSession, user }
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

function getTwoFactorErrorCode(
  { twoFactorMethod, passkeyOnly }: User,
  verifyingAction: VerifyingAction
): "two_factor_not_set" | "passkey_required" | null {
  if (passkeyOnly || verifyingAction === "passkey_only_update") {
    return "passkey_required"
  }

  return twoFactorMethod === null ? "two_factor_not_set" : null
}

export async function verifyIdentityVerificationUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  password: string
): Promise<ActionResult<"verify_identity_verification_user_password">> {
  const validated = await validateActionIdentityVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyIdentityVerificationUserPassword,
    authSessionToken,
    identityVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { identityVerificationSession, user } = validated

  const twoFactorErrorCode = getTwoFactorErrorCode(
    user,
    identityVerificationSession.verifyingAction
  )

  // Without a second step, each action has its own password check.
  if (twoFactorErrorCode !== null) {
    return { errorCode: twoFactorErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (
    user.passwordHash === null ||
    user.passwordSalt === null ||
    !constantTimeCompare(
      user.passwordHash,
      await hashUserPassword(server, password, user.passwordSalt)
    )
  ) {
    logIdentityVerificationTwoFactorRequestEvent(
      server,
      requestEventIdentityVerificationUserPasswordVerificationFailed,
      requestId,
      clientIPAddress,
      user.id,
      identityVerificationSession
    )

    return { errorCode: "incorrect_password" }
  }

  try {
    await setIdentityVerificationSessionUserPasswordAsVerified(
      server,
      identityVerificationSession.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationUserPassword,
      `failed to set identity verification session user password as verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationTwoFactorRequestEvent(
    server,
    requestEventIdentityVerificationUserPasswordVerified,
    requestId,
    clientIPAddress,
    user.id,
    identityVerificationSession
  )

  return { values: {} }
}

export async function verifyIdentityVerificationTOTPAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  totp: string
): Promise<ActionResult<"verify_identity_verification_totp">> {
  const validated = await validateActionIdentityVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyIdentityVerificationTOTP,
    authSessionToken,
    identityVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { identityVerificationSession, user } = validated

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "totp",
    identityVerificationSession.userPasswordVerified
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userTwoFactorCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let proof: TwoFactorProof | null

  try {
    proof = await verifyUserTOTP(server, user.id, totp)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationTOTP,
      `failed to verify user totp: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (proof === null) {
    logIdentityVerificationTwoFactorRequestEvent(
      server,
      requestEventIdentityVerificationTOTPVerificationFailed,
      requestId,
      clientIPAddress,
      user.id,
      identityVerificationSession
    )

    return { errorCode: "incorrect_totp" }
  }

  try {
    await completeIdentityVerificationWithTwoFactor(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      user.id,
      proof
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationTOTP,
      `failed to complete identity verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationTwoFactorRequestEvent(
    server,
    requestEventIdentityVerificationTOTPVerificationCompleted,
    requestId,
    clientIPAddress,
    user.id,
    identityVerificationSession
  )

  await server.userTwoFactorCodeVerificationRateLimit.reset?.(user.id)

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } }
}

export async function verifyIdentityVerificationRecoveryCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  recoveryCode: string
): Promise<ActionResult<"verify_identity_verification_recovery_code">> {
  const validated = await validateActionIdentityVerificationSession(
    server,
    requestId,
    clientIPAddress,
    actionVerifyIdentityVerificationRecoveryCode,
    authSessionToken,
    identityVerificationSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { identityVerificationSession, user } = validated

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "recovery_code",
    identityVerificationSession.userPasswordVerified
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userRecoveryCodeVerificationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let proof: TwoFactorProof | null

  try {
    proof = verifyRecoveryCodePattern(recoveryCode)
      ? await verifyUserRecoveryCode(server, user.id, recoveryCode)
      : null
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationRecoveryCode,
      `failed to verify user recovery code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (proof === null) {
    logIdentityVerificationTwoFactorRequestEvent(
      server,
      requestEventIdentityVerificationRecoveryCodeVerificationFailed,
      requestId,
      clientIPAddress,
      user.id,
      identityVerificationSession
    )

    return { errorCode: "incorrect_recovery_code" }
  }

  try {
    await completeIdentityVerificationWithTwoFactor(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      user.id,
      proof
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationRecoveryCode,
      `failed to complete identity verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationTwoFactorRequestEvent(
    server,
    requestEventIdentityVerificationRecoveryCodeVerificationCompleted,
    requestId,
    clientIPAddress,
    user.id,
    identityVerificationSession
  )

  await notifyRecoveryCodeUsed(
    server,
    requestId,
    clientIPAddress,
    actionVerifyIdentityVerificationRecoveryCode,
    user
  )

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } }
}
