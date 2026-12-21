import type { ActionResult } from "./actions"
import {
  type ActionName,
  type SessionTokenKey,
  sessionTokenCookieNames,
  sessionsEndedByError,
  sessionsEndedBySuccess,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import type { Server } from "./server"

// The longest browsers allow. The server decides when an auth session ends.
const authSessionTokenCookieMaxAge = 60 * 60 * 24 * 400
const sessionTokenCookieMaxAge = 60 * 60 * 24

export function setSessionTokenCookies(
  server: Server,
  headers: Headers,
  actionName: ActionName,
  sentSessionTokenKeys: readonly SessionTokenKey[],
  result: ActionResult
): void {
  if ("errorCode" in result) {
    if (result.errorCode === "invalid_auth_session_token") {
      setBlankSessionTokenCookies(server, headers, sentSessionTokenKeys)
    } else if (
      result.errorCode === "session_mismatch" ||
      /^invalid_\w+_session_token$/.test(result.errorCode)
    ) {
      setBlankSessionTokenCookies(
        server,
        headers,
        sentSessionTokenKeys.filter((key) => key !== "authSessionToken")
      )
    }

    const endedByError: Partial<Record<string, readonly SessionTokenKey[]>> =
      sessionsEndedByError[actionName] ?? {}

    setBlankSessionTokenCookies(server, headers, endedByError[result.errorCode] ?? [])
    return
  }

  setBlankSessionTokenCookies(server, headers, sessionsEndedBySuccess[actionName])

  if ("cancelledAction" in result.values) {
    setBlankSessionTokenCookies(server, headers, [
      verifyingActionSessionTokenKeys[result.values.cancelledAction]
    ])
  }

  for (const [key, value] of Object.entries(result.values)) {
    if (isSessionTokenKey(key)) {
      setCookie(
        server,
        headers,
        sessionTokenCookieNames[key],
        value as string,
        key === "authSessionToken" ? authSessionTokenCookieMaxAge : sessionTokenCookieMaxAge
      )
    }
  }
}

export function isSessionTokenKey(key: string): key is SessionTokenKey {
  return Object.hasOwn(sessionTokenCookieNames, key)
}

function setBlankSessionTokenCookies(
  server: Server,
  headers: Headers,
  keys: readonly SessionTokenKey[]
): void {
  for (const key of keys) {
    setCookie(server, headers, sessionTokenCookieNames[key], "", 0)
  }
}

function setCookie(
  server: Server,
  headers: Headers,
  name: string,
  value: string,
  maxAge: number
): void {
  const domain = server.cookieDomain === null ? "" : `; Domain=${server.cookieDomain}`
  const secure = server.https() ? "; Secure" : ""

  headers.append(
    "Set-Cookie",
    `${name}=${value}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Path=/${domain}${secure}`
  )
}
