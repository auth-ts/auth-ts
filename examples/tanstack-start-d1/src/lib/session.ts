import type { AuthSessionState } from "@auth-ts/auth"
import { redirect } from "@tanstack/react-router"
import { appendResponseHeader, deleteCookie, getRequest } from "@tanstack/react-start/server"
import { auth } from "./auth"

export function redirectTo(path: string, expiredCookieName?: string): never {
  if (expiredCookieName !== undefined) {
    deleteCookie(expiredCookieName, { path: "/" })
  }
  throw redirect({ href: path })
}

export async function requireAuthSession(): Promise<AuthSessionState> {
  const authSession = await auth.getAuthSession(getRequest())
  if (authSession === null) {
    return redirectTo("/sign-in", "auth_session_token")
  }
  appendResponseHeader("Set-Cookie", authSession.authSessionTokenCookie)
  return authSession
}

export async function requireSignedOut(): Promise<void> {
  if ((await auth.getAuthSession(getRequest())) !== null) {
    redirectTo("/account")
  }
}
