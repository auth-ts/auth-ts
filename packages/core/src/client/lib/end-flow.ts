import type { FlowTokenField } from "../../verification-code/flow"
import type { AuthClientInternals } from "../core/auth-client-internals"

/** Ends a flow, keeping tokens a newer flow replaced. */
export async function endFlow<T>(
  internals: AuthClientInternals,
  request: () => Promise<unknown>,
  fields: (result: T) => FlowTokenField[]
): Promise<T> {
  const tokens = { ...internals.flowTokens }
  const challenge = internals.passkeyVerificationChallenge
  const result = (await request()) as T
  const ended = fields(result)
  for (const field of ended)
    if (internals.flowTokens[field] === tokens[field])
      delete internals.flowTokens[field]
  if (
    ended.includes("identityVerificationSessionToken") &&
    internals.passkeyVerificationChallenge === challenge
  )
    delete internals.passkeyVerificationChallenge

  return result
}
