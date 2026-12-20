import type { AuthSession } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import type { RefreshCookie } from "./session-cookies"
import type { SessionCredential } from "./session-token"
import { findSession, parseSessionToken } from "./session-token"

/** A refresh cookie and its session row. */
export interface PresentedSession extends RefreshCookie {
  /** `null` unless the token is `id.secret`. */
  credential: SessionCredential | null
  /** Counts only if its user matches. */
  session: AuthSession | null
}

/** One store read per cookie. */
export function presentedSessions(
  internals: AuthInternals,
  cookies: RefreshCookie[],
  { live = true, read = true }: { live?: boolean; read?: boolean } = {}
): Promise<PresentedSession[]> {
  return Promise.all(
    cookies.map(async (cookie) => {
      const credential = await parseSessionToken(cookie.token)
      const session =
        read && credential
          ? await findSession(internals, credential, { live })
          : null

      return { ...cookie, credential, session }
    })
  )
}

/** Owned sessions, newest `key` first. */
export function newestSessions(
  presented: PresentedSession[],
  key: "createdAt" | "updatedAt" = "createdAt"
) {
  return presented
    .flatMap(({ session, ...cookie }) =>
      session?.userId === cookie.userId ? [{ ...cookie, session }] : []
    )
    .sort(
      (first, second) =>
        second.session[key].getTime() - first.session[key].getTime() ||
        second.session.createdAt.getTime() -
          first.session.createdAt.getTime() ||
        (first.sessionId < second.sessionId ? 1 : -1)
    )
}
