import { type AuthSession, InvalidAuthSessionTokenError } from "@auth-ts/auth"
import { redirect } from "@tanstack/react-router"
import { deleteCookie, getRequest } from "@tanstack/react-start/server"
import { auth } from "./auth"

export function redirectTo(path: string, ...blankCookieNames: string[]): never {
  for (const name of blankCookieNames) {
    // The name starts with __Host- on HTTPS.
    deleteCookie(name, { path: "/" })
    deleteCookie(`__Host-${name}`, { path: "/", secure: true })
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

export async function requireAuthSession(): Promise<{
  authSession: AuthSession
  authSessionToken: string
}> {
  return await redirectOnError(
    auth.validateRequestAuthSessionToken(getRequest()),
    InvalidAuthSessionTokenError,
    "/sign-in"
  )
}

export async function requireSignedOut({ addAccount }: { addAccount?: true }): Promise<void> {
  if (addAccount) {
    return
  }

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
