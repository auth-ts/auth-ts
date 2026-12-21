import { type AuthSession, InvalidAuthSessionTokenError } from "@auth-ts/auth"
import { redirect } from "@tanstack/react-router"
import { deleteCookie, getRequest, setCookie } from "@tanstack/react-start/server"
import { auth } from "./auth"

export function redirectTo(path: string, ...blankCookieNames: string[]): never {
  for (const name of blankCookieNames) {
    deleteCookie(name, { path: "/" })
  }
  throw redirect({ href: path })
}

export async function redirectOnError<T>(
  promise: Promise<T>,
  expectedError: new () => Error,
  path: string,
  ...blankCookieNames: string[]
): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof expectedError) {
      return redirectTo(path, ...blankCookieNames)
    }
    throw error
  }
}

export async function requireAuthSession(): Promise<[AuthSession, string]> {
  const request = getRequest()
  const [authSession, authSessionToken] = await redirectOnError(
    auth.validateRequestAuthSessionToken(request),
    InvalidAuthSessionTokenError,
    "/sign-in",
    "auth_session_token"
  )
  setCookie("auth_session_token", authSessionToken, {
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
    sameSite: "lax",
    secure: request.url.startsWith("https://")
  })
  return [authSession, authSessionToken]
}

export async function requireSignedOut(): Promise<void> {
  try {
    await auth.validateRequestAuthSessionToken(getRequest())
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return
    }
    throw error
  }
  redirectTo("/account")
}
