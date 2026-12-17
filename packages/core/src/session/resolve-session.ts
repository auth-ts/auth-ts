import type { AuthSession, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { selectOne } from "../lib/select-one"
import { base64ToBytes } from "../shared/base64url"
import { readHints, winningHint } from "../shared/hint-cookie"
import { isBearerTransport } from "../shared/session-transport"
import type { CallerInput } from "./authenticate"
import { verifyBearer } from "./authenticate"
import { deleteSessions } from "./delete-sessions"
import type { PresentedSession } from "./presented-sessions"
import { newestSessions, presentedSessions } from "./presented-sessions"
import type { RefreshCookie } from "./session-cookies"
import { readRefreshCookies } from "./session-cookies"
import { sessionAge, slideSession, validateSessionToken } from "./session-token"

/**
 * The minimal carrier for anything that reads the refresh cookie.
 *
 * A `Request` satisfies this structurally, so `getToken(request)` compiles; and
 * headers-only contexts — Next's `headers()`, a TanStack server function, tRPC's
 * context, middleware — need no fake `Request`. It is `Headers` rather than a
 * plain record deliberately: `Headers` normalizes casing, so `Cookie` and
 * `cookie` cannot become a bug.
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
      readRefreshCookies(internals, headers).filter(
        (cookie) => cookie.userId === userId
      )
    )
  )

  return held
    ? {
        ...held,
        session: await slideSession(internals, held.session, headers)
      }
    : null
}

/** Hinted user's session first, else the newest. */
export async function resolveSession(
  internals: AuthInternals,
  headers: Headers
): Promise<CookieSessions> {
  const cookies = readRefreshCookies(internals, headers)
  const hinted = winningHint(readHints(headers.get("cookie")))?.userId
  const active = cookies.filter(({ userId }) => userId === hinted)
  const gone: RefreshCookie[] = []

  const answer = async (
    presented: PresentedSession[],
    named?: AuthUser | null
  ) => {
    gone.push(...presented.filter(({ session }) => !session))
    for (const { session, ...cookie } of newestSessions(presented)) {
      const user =
        named ??
        (await selectOne(internals, "users", { id: { eq: cookie.userId } }))
      if (user)
        return {
          session: await slideSession(internals, session, headers),
          user,
          cookie
        }
      // Orphaned session: its user row is gone
      await deleteSessions(internals, { id: { eq: session.id } })
    }

    return null
  }

  const [first, named] = await Promise.all([
    presentedSessions(internals, active),
    hinted && active.length > 0
      ? selectOne(internals, "users", { id: { eq: hinted } })
      : null
  ])
  const resolved =
    (await answer(first, named)) ??
    (await answer(
      await presentedSessions(
        internals,
        cookies.filter((cookie) => !active.includes(cookie))
      )
    ))

  return { resolved, gone }
}

/**
 * Resolves the session the caller is acting from, by token where it can.
 *
 * For the two endpoints that need the *session* rather than just who is
 * calling — verifying a sign-in code, and the OAuth callback — because both may
 * be converting a guest whose session is about to be replaced. A live token
 * names the session outright, and reading that row costs no write. Anything
 * else — no token, a spent one, or one naming a session since revoked — falls
 * through to the cookie, which is what makes the callback work at all: it
 * arrives as a top-level navigation that can carry no `Authorization` header.
 *
 * @returns The session and user, or `null` when neither credential resolves.
 */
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

/**
 * Resolves the session a live token names, and never the cookie.
 *
 * The half of {@link resolveCallerSession} that reads only what the token
 * says, for callers that need the answer to be about *this* token: a cookie
 * fallback would answer with whichever session the browser happens to hold,
 * which is a different question, and would slide it on the way past.
 *
 * The expiry check has to be here as well as in `validateSessionToken`: `selectOne` by
 * id would happily return a row whose lifetime has run out.
 *
 * @returns The session and user, or `null` when no live token named a live one.
 */
export async function resolveTokenSession(
  internals: AuthInternals,
  input: CallerInput
): Promise<ResolvedSession | null> {
  const { caller } = await verifyBearer(internals, input)
  if (!caller) return null

  // The user is read beside the session, keyed by the token's `sub`; the
  // row's own `userId` settles a mismatch.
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
  if (
    !token ||
    base64ToBytes(token.slice(token.lastIndexOf(".") + 1))?.length !== 32
  )
    return null
  const session = await validateSessionToken(internals, token, headers)
  if (!session) return null
  const user = await selectOne(internals, "users", {
    id: { eq: session.userId }
  })
  return user ? { user, session } : null
}
