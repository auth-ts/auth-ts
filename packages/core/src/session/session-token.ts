import type { AuthSession } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { constantTimeEqual, hexToBytes, toHex } from "../lib/hash"
import { getIpAddress } from "../lib/ip-address"
import { parseDuration } from "../lib/parse-duration"
import { selectOne } from "../lib/select-one"
import { base64ToBytes, bytesToBase64 } from "../shared/base64url"

// Lucia's auth_session.ts, 0BSD
/** Session id and SHA-256 of secret. */
export interface SessionCredential {
  id: string
  secretHash: Uint8Array
}

/** A random secret and its SHA-256 hex. */
export async function generateSessionSecret() {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const secretHash = toHex(await crypto.subtle.digest("SHA-256", secret))

  return { secret, secretHash }
}

/** Joins an id and its secret. */
export function createSessionToken(
  sessionId: string,
  sessionSecret: Uint8Array
) {
  return `${sessionId}.${bytesToBase64(sessionSecret)}`
}

/** Parses `id.secret`, hashing the secret. */
export async function parseSessionToken(
  authSessionToken: string
): Promise<SessionCredential | null> {
  // Base64 has no dot; ids may.
  const separator = authSessionToken.lastIndexOf(".")
  if (separator === -1) {
    return null
  }
  const authSessionId = authSessionToken.slice(0, separator)
  const encodedAuthSessionSecret = authSessionToken.slice(separator + 1)

  const authSessionSecret = base64ToBytes(encodedAuthSessionSecret)
  if (!authSessionSecret) {
    return null
  }

  const authSessionSecretHashBuffer = await crypto.subtle.digest(
    "SHA-256",
    authSessionSecret
  )

  return {
    id: authSessionId,
    secretHash: new Uint8Array(authSessionSecretHashBuffer)
  }
}

/** Filters for live and stale sessions. */
export function sessionAge(internals: AuthInternals) {
  const { sliding, ttl } = internals.config.session
  const cutoff = new Date(Date.now() - parseDuration(ttl))

  return sliding
    ? {
        live: { updatedAt: { gt: cutoff } },
        stale: { updatedAt: { lt: cutoff } }
      }
    : {
        live: { createdAt: { gt: cutoff } },
        stale: { createdAt: { lt: cutoff } }
      }
}

/** The session a valid credential names. */
export async function findSession(
  internals: AuthInternals,
  { id, secretHash }: SessionCredential,
  { live = true }: { live?: boolean } = {}
): Promise<AuthSession | null> {
  const authSession = await selectOne(internals, "sessions", {
    id: { eq: id },
    ...(live ? sessionAge(internals).live : {})
  })
  if (authSession === null) {
    return null
  }

  const secretCorrect = constantTimeEqual(
    secretHash,
    hexToBytes(authSession.secretHash)
  )
  if (!secretCorrect) {
    return null
  }

  return authSession
}

/** Session user agent and client IP. */
export function sessionStamp(internals: AuthInternals, headers: Headers) {
  const userAgent = headers.get("user-agent")
  const ipAddress = getIpAddress(headers, internals.config.ipAddressHeader)

  return {
    ...(userAgent ? { userAgent } : {}),
    ...(ipAddress ? { ipAddress } : {})
  }
}

/** Resolves a token's live session, restamping it. */
export async function validateSessionToken(
  internals: AuthInternals,
  authSessionToken: string | undefined,
  headers: Headers
): Promise<AuthSession | null> {
  if (!authSessionToken) {
    internals.log.debug("no refresh credential on request")
    return null
  }

  const credential = await parseSessionToken(authSessionToken)
  const authSession = credential && (await findSession(internals, credential))
  if (!authSession) {
    internals.log.debug("no live session for this refresh credential")
    return null
  }

  return slideSession(internals, authSession, headers)
}

/** Slides a due session, unless revoked. */
export async function slideSession(
  internals: AuthInternals,
  authSession: AuthSession,
  headers: Headers
): Promise<AuthSession | null> {
  const now = new Date()
  const writeAfter = Math.min(
    parseDuration(internals.config.session.ttl) / 2,
    60 * 60 * 1000
  )
  if (now.getTime() - authSession.updatedAt.getTime() < writeAfter) {
    return authSession
  }

  const [slid] = await internals.db.update({
    table: "sessions",
    // Never revives a session revoked meanwhile
    where: { id: { eq: authSession.id }, ...sessionAge(internals).live },
    values: { updatedAt: now, ...sessionStamp(internals, headers) }
  })

  return slid ?? null
}
