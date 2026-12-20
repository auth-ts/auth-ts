import { requireOwnedClaimsAbsent } from "../core/auth-config"
import type { AuthSession, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { unauthenticated } from "../http/auth-api-error"
import { AuthConfigError } from "../http/auth-config-error"
import { signToken } from "../jwt/sign-token"
import { toHex } from "../lib/hash"
import { insertedRow, stampRow } from "../lib/insert-row"
import { errorName } from "../lib/logger"
import { parseDuration, parseDurationSeconds } from "../lib/parse-duration"
import { sweepExpired } from "../lib/sweep-expired"
import { REFRESH_AHEAD_MS } from "../shared/refresh-ahead"
import {
  isBearerTransport,
  MAX_REFRESH_COOKIES,
  MAX_SESSION_ID_LENGTH,
  MAX_SESSIONS
} from "../shared/session-transport"
import { mergeGuestInto } from "./convert-guest"
import { deleteSessions } from "./delete-sessions"
import { presentedSessions } from "./presented-sessions"
import type { ResolvedSession } from "./resolve-session"
import {
  activeCookie,
  clearRefreshCookie,
  readActiveCookie,
  readRefreshCookies,
  refreshCookie
} from "./session-cookies"
import {
  createSessionToken,
  generateSessionSecret,
  sessionAge,
  sessionStamp
} from "./session-token"

/** What issuing a session produced. */
export interface IssueResult {
  token: string
  user: AuthUser
  session: AuthSession
  /** `Set-Cookie` headers the caller must send. */
  headers: Headers
  sessionToken?: string
  multiUser?: boolean
}

/** Everything issuing needs from the request. */
export interface IssueSessionInput {
  user: AuthUser
  headers: Headers
  /** Proof methods, as RFC 8176 values. */
  amr: string[]
  /** A guest caller is merged, then deleted. */
  caller?: ResolvedSession | null
  /** Throwing removes the new session. */
  confirm?: () => Promise<void>
}

/** Creates a session, minting its token. */
export async function issueSession(
  internals: AuthInternals,
  { user, headers, caller, amr, confirm }: IssueSessionInput
): Promise<IssueResult> {
  const { config } = internals
  const bearer = isBearerTransport(headers)
  const { secret, secretHash } = await generateSessionSecret()
  const cookies = await readRefreshCookies(
    internals,
    headers,
    Number.POSITIVE_INFINITY
  )

  const inserted = stampRow(internals, "sessions", {
    userId: user.id,
    secretHash,
    amr,
    ...sessionStamp(internals, headers)
  }).then(async (values) => {
    const row = insertedRow(
      "sessions",
      await internals.db.insert({ table: "sessions", values })
    )
    if (
      typeof row.id !== "string" ||
      !row.id ||
      row.id.length > MAX_SESSION_ID_LENGTH
    ) {
      await deleteSessions(internals, {
        id: { eq: row.id },
        secretHash: { eq: secretHash }
      }).catch((cleanup: unknown) => {
        internals.log.error("orphaned session cleanup failed", {
          errorName: errorName(cleanup)
        })
      })
      throw new AuthConfigError(
        `A session id is empty or longer than ${MAX_SESSION_ID_LENGTH} characters. Make generateId, or the database's default id, return 1 to ${MAX_SESSION_ID_LENGTH} characters.`
      )
    }
    return row
  })
  // Retire sessions this cookie write orphans
  const [token, , held] = await Promise.all([
    inserted.then(async (session) => {
      const signed = await mintAccessToken(internals, user, session)
      if (!signed) throw unauthenticated()
      return signed
    }),
    sweepExpired(internals, "sessions", sessionAge(internals).stale),
    presentedSessions(internals, cookies.slice(0, MAX_REFRESH_COOKIES), {
      live: false,
      read: config.multiUser
    })
  ])
    .then(async (issued) => {
      await confirm?.()
      if (caller?.user.type === "guest" && caller.user.id !== user.id) {
        await mergeGuestInto(internals, caller.user, user)
      }
      return issued
    })
    .catch(async (error: unknown) => {
      const orphan = await inserted.catch(() => null)
      if (orphan)
        await deleteSessions(internals, { id: { eq: orphan.id } }).catch(
          (cleanup: unknown) => {
            internals.log.error("orphaned session cleanup failed", {
              errorName: errorName(cleanup)
            })
          }
        )
      throw error
    })
  const session = await inserted
  const rawToken = createSessionToken(session.id, secret)
  const stranded = held.filter(
    ({ session }) => !config.multiUser || session?.userId === user.id
  )
  const superseded = new Map(
    stranded.flatMap(({ credential }) =>
      credential ? [[credential.id, toHex(credential.secretHash)] as const] : []
    )
  )
  const active = readActiveCookie(internals, headers)?.sessionId
  const activeUser = cookies.find(
    ({ sessionId }) => sessionId === active
  )?.userId
  // Unread cookies count as least recently used
  const lastUse = new Map<string, number>(
    cookies.flatMap(({ userId }) =>
      userId === user.id
        ? []
        : [
            [
              userId,
              userId === activeUser ? Number.POSITIVE_INFINITY : 0
            ] as const
          ]
    )
  )
  for (const { userId, session } of held)
    if (lastUse.has(userId) && session?.userId === userId)
      lastUse.set(
        userId,
        Math.max(lastUse.get(userId) ?? 0, session.updatedAt.getTime())
      )
  const evicted = new Set(
    config.multiUser && !bearer
      ? [...lastUse]
          .sort(([, first], [, second]) => first - second)
          .slice(0, Math.max(0, lastUse.size - MAX_SESSIONS + 1))
          .map(([userId]) => userId)
      : []
  )
  for (const { userId, session, credential } of held)
    if (evicted.has(userId) && session?.userId === userId && credential)
      superseded.set(credential.id, toHex(credential.secretHash))
  if (
    caller &&
    (caller.user.type === "guest" ||
      (bearer && (!config.multiUser || caller.user.id === user.id)))
  ) {
    superseded.set(caller.session.id, caller.session.secretHash)
  }
  // Only after the replacement exists
  superseded.delete(session.id)

  // The sign-in stands even if this fails
  await Promise.all(
    [...superseded].map(([id, secretHash]) =>
      deleteSessions(internals, {
        id: { eq: id },
        secretHash: { eq: secretHash }
      })
    )
  ).then(
    () => {
      if (superseded.size > 0) {
        internals.log.debug("superseded sessions deleted")
      }
    },
    (error: unknown) => {
      internals.log.error("superseded session cleanup failed", {
        errorName: errorName(error)
      })
    }
  )

  const responseHeaders = new Headers()

  if (bearer)
    return {
      token,
      user,
      session,
      headers: responseHeaders,
      sessionToken: rawToken,
      multiUser: config.multiUser
    }

  for (const cookie of [...held, ...cookies.slice(MAX_REFRESH_COOKIES)]) {
    if (
      cookie.userId === user.id ||
      evicted.has(cookie.userId) ||
      stranded.some((strand) => strand === cookie) ||
      superseded.has(cookie.sessionId)
    )
      responseHeaders.append(
        "set-cookie",
        clearRefreshCookie(internals, cookie)
      )
    else if (cookie.ownCookieMissing)
      responseHeaders.append("set-cookie", refreshCookie(internals, cookie))
  }
  responseHeaders.append(
    "set-cookie",
    refreshCookie(internals, {
      userId: user.id,
      sessionId: session.id,
      token: rawToken
    })
  )
  responseHeaders.append("set-cookie", activeCookie(internals, rawToken))

  return { token, user, session, headers: responseHeaders }
}

// No name or address: tokens get logged
function accessTokenClaims(user: AuthUser, session: AuthSession) {
  return {
    userId: user.id,
    type: user.type,
    sid: session.id,
    ...(session.amr?.length ? { amr: session.amr } : {})
  }
}

/** Signs a session's access token; null once it has ended. */
export async function mintAccessToken(
  internals: AuthInternals,
  user: AuthUser,
  session: AuthSession
) {
  const { config } = internals
  const { signingKey, kid } = await internals.keys()
  const claims =
    typeof config.jwt.claims === "function"
      ? requireOwnedClaimsAbsent(await config.jwt.claims(user, session))
      : config.jwt.claims
  const sessionTtl = parseDuration(config.session.ttl)
  const jwtTtl = parseDuration(config.jwt.ttl)
  const now = Date.now()
  // Stale tokens slide the session
  const slideDue =
    session.updatedAt.getTime() +
    sessionTtl / 2 +
    Math.min(sessionTtl / 2, REFRESH_AHEAD_MS) -
    now
  const sessionLeft =
    Math.ceil((session.createdAt.getTime() + sessionTtl) / 1000) -
    Math.floor(now / 1000)
  if (!config.session.sliding && sessionLeft <= 0) return null

  return signToken(
    {
      signingKey,
      algorithm: config.jwt.alg,
      kid,
      ttl: config.session.sliding
        ? slideDue < jwtTtl
          ? `${Math.ceil(slideDue / 1000)}s`
          : config.jwt.ttl
        : sessionLeft < parseDurationSeconds(config.jwt.ttl)
          ? `${sessionLeft}s`
          : config.jwt.ttl,
      now,
      claims,
      ...(config.issuer ? { issuer: config.issuer } : {}),
      ...(config.jwt.audience ? { audience: config.jwt.audience } : {})
    },
    accessTokenClaims(user, session)
  )
}
