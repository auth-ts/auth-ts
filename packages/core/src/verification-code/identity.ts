import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { generateWebauthnChallenge } from "../passkey/webauthn"
import type { CallerInput } from "../session/authenticate"
import { authenticateUser } from "../session/authenticate"
import type { VerifiedAction } from "../shared/action-token-fields"
import { ACTION_TOKEN_FIELDS } from "../shared/action-token-fields"
import type { verifyCode } from "./code"
import type { FlowTokens } from "./flow"
import {
  clearFlowTokens,
  createFlow,
  flowName,
  issueFlowTokens,
  readFlowToken,
  validateFlowToken
} from "./flow"
import { accountIdentifier } from "./resolve-code-identifier"

/** What every action step is called with. */
export type ActionInput = CallerInput & FlowTokens

/** How a start response documents the challenge. */
export const PASSKEY_VERIFICATION_CHALLENGE_SCHEMA = {
  type: "string",
  description:
    "Base64url. What a passkey signs to verify identity, in place of a code."
} as const

/** Starts an action and its identity check. */
export async function startAction(
  internals: AuthInternals,
  input: CallerInput,
  verifyingAction: VerifiedAction,
  prepare?: (userId: string) => Promise<{ passkeyId?: string }>
) {
  const { caller, user } = await authenticateUser(internals, input)
  if (!accountIdentifier(user)) throw new AuthApiError("guestCannotReceiveCode")
  const target = await prepare?.(caller.userId)

  const owner = {
    userId: caller.userId,
    sessionId: caller.sessionId,
    verifyingAction
  }
  const action = await createFlow(internals, { ...owner, ...target })
  const passkeyVerificationChallenge = generateWebauthnChallenge()
  const identity = await createFlow(internals, {
    ...owner,
    verifyingActionId: action.flow.id,
    passkeyVerificationChallenge
  })
  const name = flowName(verifyingAction)
  internals.log.info(`${name}Started`, {
    authSessionId: caller.sessionId,
    userId: caller.userId,
    [`${name}SessionId`]: action.flow.id,
    ...target,
    identityVerificationSessionId: identity.flow.id
  })

  const issued = issueFlowTokens(internals, input.headers, {
    [ACTION_TOKEN_FIELDS[verifyingAction]]: action.token,
    identityVerificationSessionToken: identity.token
  })

  return {
    ...issued,
    data: { ...issued.data, passkeyVerificationChallenge }
  }
}

/** The caller's action, once identity is verified. */
export async function requireVerifiedAction(
  internals: AuthInternals,
  input: ActionInput,
  verifyingAction: VerifiedAction,
  cancelling = false
) {
  const { caller, user } = await authenticateUser(internals, input)
  const flow = await validateFlowToken(
    internals,
    readFlowToken(internals, input, ACTION_TOKEN_FIELDS[verifyingAction]),
    [verifyingAction]
  )
  if (flow.sessionId !== caller.sessionId) {
    throw new AuthApiError("sessionMismatch")
  }
  // The account already has it: used
  if (
    (flow.emailAddress && flow.emailAddress === user.emailAddress) ||
    (flow.phoneNumber && flow.phoneNumber === user.phoneNumber)
  ) {
    throw new AuthApiError("invalidCode")
  }
  // A set identifier proves identity was verified
  const locked = cancelling && (flow.emailAddress || flow.phoneNumber)
  if (!flow.identityVerified && !locked) {
    throw new AuthApiError("verificationRequired")
  }

  return { caller, user, flow }
}

/** Deletes an action and its identity checks. */
export async function deleteAction(internals: AuthInternals, actionId: string) {
  const [deleted] = await internals.db.delete({
    table: "verifications",
    where: { id: { eq: actionId } }
  })
  if (!deleted) throw new AuthApiError("conflict")

  await internals.db.delete({
    table: "verifications",
    where: { verifyingActionId: { eq: actionId } }
  })
}

/** Spends a verified action, once. */
export async function claimAction(
  internals: AuthInternals,
  actionId: string,
  checkedCode?: Awaited<ReturnType<typeof verifyCode>>
) {
  const [claimed] = await internals.db.delete({
    table: "verifications",
    where: {
      id: { eq: actionId },
      identityVerified: { eq: true },
      ...checkedCode
    }
  })
  if (!claimed) throw new AuthApiError("conflict")
}

/** Cancels a verified action. */
export async function cancelAction(
  internals: AuthInternals,
  input: ActionInput,
  verifyingAction: VerifiedAction
) {
  const { flow } = await requireVerifiedAction(
    internals,
    input,
    verifyingAction,
    true
  )
  await deleteAction(internals, flow.id)

  return {
    data: undefined,
    status: 204,
    headers: clearFlowTokens(internals, [ACTION_TOKEN_FIELDS[verifyingAction]])
  }
}
