import type { AuthSession, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { selectOne } from "../lib/select-one"
import { base64ToBytes } from "../shared/base64url"
import {
  isBearerTransport,
  splitSessionToken
} from "../shared/session-transport"
import type { CallerInput } from "./authenticate"
import { verifyBearer } from "./authenticate"
import { deleteSessions } from "./delete-sessions"
import { newestSessions, presentedSessions } from "./presented-sessions"
import type { RefreshCookie } from "./session-cookies"
import { readActiveCookie, readRefreshCookies } from "./session-cookies"
import {
  findSession,
  parseSessionToken,
  sessionAge,
  slideSession,
  validateSessionToken
} from "./session-token"

/**
 * Request headers to read the refresh cookie from.
 *
 * A `Request` satisfies this, and so does `{ headers }` from a headers-only
 * context such as a server function or middleware.
 */
export interface HeadersInput {
  headers: Headers
}

/** A resolved session together with its user. */
export interface ResolvedSession {
  session: AuthSession
  user: AuthUser
}

/** What the cookies resolved to. */
export interface CookieSessions {
  resolved: (ResolvedSession & { cookie: RefreshCookie }) | null
  /** Cookies whose session has ended. */
  gone: RefreshCookie[]
  /** The active cookie must be written, or cleared. */
  activate: boolean
}

/** One user's newest live cookie session. */
export async function resolveSessionRowForUser(
  internals: AuthInternals,
  headers: Headers,
  userId: string
): Promise<(RefreshCookie & { session: AuthSession }) | null> {
  const [held] = newestSessions(
    await presentedSessions(
      internals,
      (await readRefreshCookies(internals, headers)).filter(
        (cookie) => cookie.userId === userId
      )
    )
  )

  const session = held && (await slideSession(internals, held.session, headers))

  return held && session ? { ...held, session } : null
}

/** The active cookie's session, else the most recently used. */
export async function resolveSession(
  internals: AuthInternals,
  headers: Headers
): Promise<CookieSessions> {
  const active = readActiveCookie(internals, headers)
  const cookies = await readRefreshCookies(internals, headers)
  const gone: RefreshCookie[] = []

  const answer = async (cookie: RefreshCookie, session: AuthSession) => {
    const user = await selectOne(internals, "users", {
      id: { eq: session.userId }
    })
    const slid = user && (await slideSession(internals, session, headers))
    if (slid) return { session: slid, user, cookie }
    // Orphaned session: its user row is gone
    if (!user) await deleteSessions(internals, { id: { eq: session.id } })
    return null
  }

  if (active) {
    const credential = await parseSessionToken(active.token)
    const session = credential && (await findSession(internals, credential))
    const resolved =
      session && (await answer({ ...active, userId: session.userId }, session))
    // Only slides renew it, sparing late replies
    if (resolved)
      return { resolved, gone, activate: resolved.session !== session }
    gone.push(
      ...cookies.filter(({ sessionId }) => sessionId === active.sessionId)
    )
  }

  const presented = await presentedSessions(
    internals,
    cookies.filter(({ sessionId }) => sessionId !== active?.sessionId)
  )
  gone.push(...presented.filter(({ session }) => !session))
  for (const { session, ...cookie } of newestSessions(presented, "updatedAt")) {
    const resolved = await answer(cookie, session)
    if (resolved) return { resolved, gone, activate: true }
    gone.push(cookie)
  }

  return { resolved: null, gone, activate: active !== undefined }
}

/** Token's session first, else the cookie's. */
export async function resolveCallerSession(
  internals: AuthInternals,
  input: CallerInput
): Promise<ResolvedSession | null> {
  const tokenSession = await resolveTokenSession(internals, input)
  return (
    tokenSession ??
    (!isBearerTransport(input.headers) && input.headers
      ? (await resolveSession(internals, input.headers)).resolved
      : null)
  )
}

/** A token's live session, ignoring cookies. */
export async function resolveTokenSession(
  internals: AuthInternals,
  input: CallerInput
): Promise<ResolvedSession | null> {
  const { caller } = await verifyBearer(internals, input)
  if (!caller) return null

  // The session row's `userId` settles a mismatch.
  const [session, named] = await Promise.all([
    selectOne(internals, "sessions", {
      id: { eq: caller.sessionId },
      ...sessionAge(internals).live
    }),
    selectOne(internals, "users", { id: { eq: caller.userId } })
  ])
  if (!session) return null

  const user =
    named?.id === session.userId
      ? named
      : await selectOne(internals, "users", { id: { eq: session.userId } })

  return user ? { session, user } : null
}

/** Session ownership comes from the validated credential. */
export async function resolveBearerSession(
  internals: AuthInternals,
  headers: Headers
): Promise<ResolvedSession | null> {
  const token = headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]
  const secret = token && splitSessionToken(token)?.secret
  if (!secret || base64ToBytes(secret)?.length !== 32) return null
  const session = await validateSessionToken(internals, token, headers)
  if (!session) return null
  const user = await selectOne(internals, "users", {
    id: { eq: session.userId }
  })
  return user ? { user, session } : null
}
