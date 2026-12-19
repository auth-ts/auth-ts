import type { AuthInternals } from "../core/auth-internals"
import { unauthenticated } from "../http/auth-api-error"
import { inspectToken } from "../jwt/verify-token"
import { selectOne } from "../lib/select-one"
import { sessionAge } from "./session-token"

/** Headers, an access token, or both. */
export interface CallerInput {
  headers?: Headers
  token?: string
}

/** The calling user and their session. */
export interface Caller {
  userId: string
  sessionId: string
}

/** Caller from an access token; no database. */
export async function verifyBearer(
  internals: AuthInternals,
  input: CallerInput
): Promise<
  | { caller: Caller }
  | { caller: null; reason: "missing" | "expired" | "invalid" }
> {
  const { headers } = input
  // Bearer scheme is case-insensitive (RFC 6750).
  const bearer =
    input.token ?? headers?.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!bearer) return { caller: null, reason: "missing" }

  const { config } = internals
  const { verificationKeys } = await internals.keys()
  const verdict = await inspectToken(
    {
      keys: verificationKeys,
      algorithm: config.jwt.alg,
      ...(config.issuer ? { issuer: config.issuer } : {}),
      ...(config.jwt.audience ? { audience: config.jwt.audience } : {})
    },
    bearer
  )

  if (
    verdict.status === "valid" &&
    verdict.claims.sub &&
    typeof verdict.claims.sid === "string"
  ) {
    return {
      caller: { userId: verdict.claims.sub, sessionId: verdict.claims.sid }
    }
  }

  return {
    caller: null,
    reason: verdict.status === "expired" ? "expired" : "invalid"
  }
}

/** Access JWTs never fall back to cookies. */
export async function authenticate(
  internals: AuthInternals,
  input: CallerInput
): Promise<Caller> {
  const verdict = await verifyBearer(internals, input)
  if (verdict.caller) return verdict.caller

  internals.log.debug("refusing a request with no live token", {
    reason: verdict.reason
  })

  throw unauthenticated()
}

/** Refuses revoked sessions whose tokens still verify. */
export async function authenticateUser(
  internals: AuthInternals,
  input: CallerInput
) {
  const caller = await authenticate(internals, input)
  const [user, session] = await Promise.all([
    selectOne(internals, "users", { id: { eq: caller.userId } }),
    selectOne(internals, "sessions", {
      id: { eq: caller.sessionId },
      ...sessionAge(internals).live
    })
  ])
  if (!user || !session) throw unauthenticated()

  return { caller, user }
}
