import type { ActionResult } from "./actions"
import {
  type ActionName,
  type SessionTokenKey,
  sessionTokenCookieNames,
  sessionsEndedByError,
  sessionsEndedBySuccess,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import { getRequestAuthSessionToken } from "./auth_session"
import { activateDeviceAuthSession } from "./device_auth_session"
import { rememberedDeviceDurationSeconds } from "./remembered_device"
import type { Server } from "./server"
import {
  createTemporarySessionToken,
  getCookie,
  getCookieNames,
  isTemporarySessionToken
} from "./session"

export interface CookieOptions {
  maxAge: number
  httpOnly: true
  sameSite: "lax"
  path: "/"
  domain?: string
  secure: boolean
}

export interface CookiesOptions {
  /** Your own prefix for the cookie names, such as `myapp` for `myapp_auth_session_token`. */
  prefix?: string
  /** Shares the cookies between subdomains, such as `example.com`. This host only by default. */
  domain?: string
}

export type SetCookie = (name: string, value: string, options: CookieOptions) => unknown

// The longest browsers allow. The server decides when an auth session ends.
const authSessionTokenCookieMaxAge = 60 * 60 * 24 * 400
const sessionTokenCookieMaxAge = 60 * 60 * 24

// With accountSwitching on, auth_session_token holds the active session and each signed-in account
// also has a cookie of its own.
export const deviceAuthSessionTokenCookiePrefix = "auth_session_token_"
export const renewedAuthSessionTokenCookieName = "auth_session_token_renewed"
// Holds the active session after signing in with rememberMe: false. A slow response that extends a
// remembered session never sets it.
export const temporaryAuthSessionTokenCookieName = "auth_session_token_temporary"
// Stays when the browser closes. Without it, that slow response could bring the remembered session
// back. Choosing a remembered session deletes it.
export const notRememberedAuthSessionTokenCookieName = "auth_session_token_not_remembered"
// Followed by the user ID, so each account in a browser is remembered separately.
export const rememberedDeviceTokenCookiePrefix = "remembered_device_token_"

// Browsers only accept a cookie with one of these names over HTTPS, and with `__Host-` also only for
// this host.
export function getCookiePrefix(server: Server): string {
  const securePrefix = server.cookieDomain === null ? "__Host-" : "__Secure-"
  const prefix = server.https() ? securePrefix : ""
  return server.cookiePrefix === null ? prefix : `${prefix}${server.cookiePrefix}_`
}

export function getCookieName(server: Server, name: string): string {
  return getCookiePrefix(server) + name
}

// The names that end with an ID. An ID has no underscore, so the names of another app with a longer
// prefix never match.
export function getCookieNamesWithId(server: Server, namePrefix: string): string[] {
  const prefix = getCookiePrefix(server)

  return getCookieNames(server.request)
    .filter((name) => name.startsWith(prefix + namePrefix))
    .map((name) => name.slice(prefix.length))
    .filter((name) => /^[a-z0-9]+$/.test(name.slice(namePrefix.length)))
}

export function getServerCookie(
  server: Server,
  name: string,
  request: Request = server.request
): string | null {
  return getCookie(request, getCookieName(server, name))
}

export function getAuthSessionId(authSessionToken: string | null): string | null {
  return authSessionToken?.match(/^([a-z0-9]+)\.[A-Za-z0-9+/]+=*(?:\.temporary)?$/)?.[1] ?? null
}

export function setActiveAuthSessionCookies(server: Server, authSessionToken: string): void {
  const cookies = server.authSessionCookies

  if (isTemporarySessionToken(authSessionToken)) {
    endCookie(server, sessionTokenCookieNames.authSessionToken)
    cookies.set(temporaryAuthSessionTokenCookieName, authSessionToken)
    cookies.set(notRememberedAuthSessionTokenCookieName, "true")
  } else {
    cookies.set(sessionTokenCookieNames.authSessionToken, authSessionToken)
    endCookie(server, temporaryAuthSessionTokenCookieName)
    endCookie(server, notRememberedAuthSessionTokenCookieName)
  }
}

export function endCookie(server: Server, name: string): void {
  if (getServerCookie(server, name) !== null) {
    server.authSessionCookies.set(name, "")
  }
}

// With accountSwitching on, extending a session never sets auth_session_token, so a slow response
// can't undo a switch. The renewed cookie takes over once the browser drops the first one.
function getExtendedAuthSessionCookies(server: Server): [name: string, value: string][] {
  const { extendedAuthSessionToken } = server

  // Without a Max-Age, there is nothing to renew.
  if (extendedAuthSessionToken === null || isTemporarySessionToken(extendedAuthSessionToken)) {
    return []
  }

  return server.accountSwitching
    ? [
        [
          `${deviceAuthSessionTokenCookiePrefix}${getAuthSessionId(extendedAuthSessionToken)}`,
          extendedAuthSessionToken
        ],
        [renewedAuthSessionTokenCookieName, extendedAuthSessionToken]
      ]
    : [[sessionTokenCookieNames.authSessionToken, extendedAuthSessionToken]]
}

function endDeviceAuthSessionCookie(server: Server): void {
  const authSessionId = getAuthSessionId(getRequestAuthSessionToken(server))

  if (server.accountSwitching && authSessionId !== null) {
    server.authSessionCookies.set(deviceAuthSessionTokenCookiePrefix + authSessionId, "")
  }
}

export function endActiveAuthSessionCookies(server: Server): void {
  server.authSessionCookies.set(sessionTokenCookieNames.authSessionToken, "")
  endCookie(server, temporaryAuthSessionTokenCookieName)

  if (server.accountSwitching) {
    server.authSessionCookies.set(renewedAuthSessionTokenCookieName, "")
    endDeviceAuthSessionCookie(server)
  }
}

export async function setSessionTokenCookies(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  headers: Headers,
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Promise<void> {
  const { authSessionToken, ...otherSessionTokens } = server.rememberMe
    ? sessionTokens
    : createTemporarySessionTokens(sessionTokens)

  if (authSessionToken === "") {
    endActiveAuthSessionCookies(server)
  } else if (authSessionToken !== undefined && server.accountSwitching) {
    await activateDeviceAuthSession(
      server,
      requestId,
      clientIPAddress,
      actionName,
      authSessionToken
    )
  } else if (authSessionToken !== undefined) {
    setActiveAuthSessionCookies(server, authSessionToken)
  }

  const cookies = new Map([...getExtendedAuthSessionCookies(server), ...server.authSessionCookies])

  for (const [key, sessionToken] of Object.entries(otherSessionTokens)) {
    cookies.set(sessionTokenCookieNames[key as SessionTokenKey], sessionToken)
  }

  for (const [name, value] of cookies) {
    headers.append("Set-Cookie", serializeCookie(server, name, value))
  }
}

function createTemporarySessionTokens(
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Partial<Record<SessionTokenKey, string>> {
  return Object.fromEntries(
    Object.entries(sessionTokens).map(([key, sessionToken]) => [
      key,
      sessionToken === "" ? "" : createTemporarySessionToken(sessionToken)
    ])
  )
}

export function getActionSessionTokens(
  server: Server,
  actionName: ActionName,
  sentSessionTokenKeys: readonly SessionTokenKey[],
  result: ActionResult
): Partial<Record<SessionTokenKey, string>> {
  const sessionTokens: Partial<Record<SessionTokenKey, string>> = {}

  for (const key of getEndedSessionTokenKeys(actionName, sentSessionTokenKeys, result)) {
    sessionTokens[key] = ""
  }

  // The user may have switched since this request was sent.
  if (server.accountSwitching && "errorCode" in result && sessionTokens.authSessionToken === "") {
    delete sessionTokens.authSessionToken
    endDeviceAuthSessionCookie(server)
  }

  // Nothing else can use this cookie while passwords are the only method.
  if (
    !server.identityVerification &&
    "values" in result &&
    (actionName === "cancel_email_address_update" ||
      actionName === "cancel_phone_number_update" ||
      actionName === "cancel_username_update" ||
      actionName === "cancel_password_update" ||
      actionName === "cancel_auth_session_deletion" ||
      actionName === "cancel_application_action" ||
      actionName === "cancel_account_deletion")
  ) {
    sessionTokens.identityVerificationSessionToken = ""
  }

  if ("values" in result) {
    for (const [key, value] of Object.entries(result.values)) {
      if (isSessionTokenKey(key)) {
        sessionTokens[key] = value as string
      }
    }
  } else if (result.twoFactorVerificationSessionToken !== undefined) {
    sessionTokens.twoFactorVerificationSessionToken = result.twoFactorVerificationSessionToken
  }

  return sessionTokens
}

export async function renewAuthSessionTokenCookie(server: Server): Promise<void> {
  try {
    for (const [name, value] of getExtendedAuthSessionCookies(server)) {
      await server.setCookie?.(
        getCookieName(server, name),
        value,
        createCookieOptions(server, name, value)
      )
    }
  } catch {
    // Some frameworks can't set cookies while rendering. A later request renews it.
  }
}

// Returns the cookies that setCookie isn't there to set.
export async function sendSessionTokenCookies(
  server: Server,
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Promise<Headers> {
  const headers = new Headers()

  // With setCookie, validateRequestAuthSessionToken has already renewed this one.
  if (server.setCookie === null) {
    for (const [name, value] of getExtendedAuthSessionCookies(server)) {
      headers.append("Set-Cookie", serializeCookie(server, name, value))
    }
  }

  for (const [key, sessionToken] of Object.entries(sessionTokens)) {
    const name = sessionTokenCookieNames[key as SessionTokenKey]

    if (server.setCookie === null) {
      headers.append("Set-Cookie", serializeCookie(server, name, sessionToken))
    } else {
      await server.setCookie(
        getCookieName(server, name),
        sessionToken,
        createCookieOptions(server, name, sessionToken)
      )
    }
  }

  return headers
}

export function isSessionTokenKey(key: string): key is SessionTokenKey {
  return Object.hasOwn(sessionTokenCookieNames, key)
}

function getEndedSessionTokenKeys(
  actionName: ActionName,
  sentSessionTokenKeys: readonly SessionTokenKey[],
  result: ActionResult
): readonly SessionTokenKey[] {
  if ("values" in result) {
    // Signing out of another account keeps the active one, so it doesn't ask for its token.
    const ended = sessionsEndedBySuccess[actionName].filter(
      (key) => key !== "authSessionToken" || sentSessionTokenKeys.includes(key)
    )

    if (!("cancelledAction" in result.values) || result.values.cancelledAction === "signin") {
      return ended
    }

    return result.values.cancelledAction === "password_reset"
      ? [...ended, "passwordResetSessionToken"]
      : [...ended, verifyingActionSessionTokenKeys[result.values.cancelledAction]]
  }

  if (result.errorCode === "invalid_auth_session_token") {
    return sentSessionTokenKeys
  }

  if (
    result.errorCode === "session_mismatch" ||
    /^invalid_\w+_session_token$/.test(result.errorCode)
  ) {
    return sentSessionTokenKeys.filter((key) => key !== "authSessionToken")
  }

  const endedByError: Partial<Record<string, readonly SessionTokenKey[]>> =
    sessionsEndedByError[actionName] ?? {}

  return endedByError[result.errorCode] ?? []
}

export function serializeCookie(server: Server, name: string, value: string): string {
  const options = createCookieOptions(server, name, value)
  const maxAge = isTemporarySessionToken(value) ? "" : `; Max-Age=${options.maxAge}`
  const domain = options.domain === undefined ? "" : `; Domain=${options.domain}`
  const secure = options.secure ? "; Secure" : ""

  return `${getCookieName(server, name)}=${value}${maxAge}; HttpOnly; SameSite=Lax; Path=/${domain}${secure}`
}

function getCookieMaxAge(name: string, value: string): number {
  if (value === "") {
    return 0
  }

  if (name.startsWith(rememberedDeviceTokenCookiePrefix)) {
    return rememberedDeviceDurationSeconds
  }

  return name === sessionTokenCookieNames.authSessionToken ||
    name.startsWith(deviceAuthSessionTokenCookiePrefix)
    ? authSessionTokenCookieMaxAge
    : sessionTokenCookieMaxAge
}

function createCookieOptions(server: Server, name: string, value: string): CookieOptions {
  return {
    maxAge: getCookieMaxAge(name, value),
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    domain: server.cookieDomain ?? undefined,
    secure: server.https()
  }
}
