import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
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

/** Starts an action and its identity check. */
export async function startAction(
  internals: AuthInternals,
  input: CallerInput,
  verifyingAction: VerifiedAction
) {
  const { caller, user } = await authenticateUser(internals, input)
  if (!accountIdentifier(user)) throw new AuthApiError("guestCannotReceiveCode")

  const owner = {
    userId: caller.userId,
    sessionId: caller.sessionId,
    verifyingAction
  }
  const action = await createFlow(internals, owner)
  const identity = await createFlow(internals, {
    ...owner,
    verifyingActionId: action.flow.id
  })
  const name = flowName(verifyingAction)
  internals.log.info(`${name}Started`, {
    authSessionId: caller.sessionId,
    userId: caller.userId,
    [`${name}SessionId`]: action.flow.id,
    identityVerificationSessionId: identity.flow.id
  })

  return issueFlowTokens(internals, input.headers, {
    [ACTION_TOKEN_FIELDS[verifyingAction]]: action.token,
    identityVerificationSessionToken: identity.token
  })
}

/** The caller's action, once identity is verified. */
export async function requireVerifiedAction(
  internals: AuthInternals,
  input: ActionInput,
  verifyingAction: VerifiedAction
) {
  const { caller, user } = await authenticateUser(internals, input)
  const flow = await validateFlowToken(
    internals,
    readFlowToken(internals, input, ACTION_TOKEN_FIELDS[verifyingAction]),
    [verifyingAction]
  )
  if (flow.sessionId !== caller.sessionId) throw new AuthApiError("invalidCode")
  if (!flow.identityVerified) throw new AuthApiError("verificationRequired")

  return { caller, user, flow }
}

/** Deletes an action and its identity checks. */
export async function deleteAction(internals: AuthInternals, actionId: string) {
  const [deleted] = await internals.db.delete({
    table: "verifications",
    where: { id: { eq: actionId } }
  })
  if (!deleted) throw new AuthApiError("invalidCode")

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
  if (!claimed) throw new AuthApiError("invalidCode")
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
    verifyingAction
  )
  await deleteAction(internals, flow.id)

  return {
    data: undefined,
    status: 204,
    headers: clearFlowTokens(internals, [ACTION_TOKEN_FIELDS[verifyingAction]])
  }
}
