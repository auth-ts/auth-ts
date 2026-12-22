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

export interface CookieOptions {
  maxAge: number
  httpOnly: true
  sameSite: "lax"
  path: "/"
  domain?: string
  secure: boolean
}

export type SetCookie = (name: string, value: string, options: CookieOptions) => unknown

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
  const sessionTokens = new Map<SessionTokenKey, string>()

  if (server.extendedAuthSessionToken !== null) {
    sessionTokens.set("authSessionToken", server.extendedAuthSessionToken)
  }

  for (const key of getEndedSessionTokenKeys(actionName, sentSessionTokenKeys, result)) {
    sessionTokens.set(key, "")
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
    sessionTokens.set("identityVerificationSessionToken", "")
  }

  if ("values" in result) {
    for (const [key, value] of Object.entries(result.values)) {
      if (isSessionTokenKey(key)) {
        sessionTokens.set(key, value as string)
      }
    }
  } else if (result.twoFactorVerificationSessionToken !== undefined) {
    sessionTokens.set("twoFactorVerificationSessionToken", result.twoFactorVerificationSessionToken)
  }

  for (const [key, sessionToken] of sessionTokens) {
    headers.append("Set-Cookie", serializeSessionTokenCookie(server, key, sessionToken))
  }
}

export async function renewAuthSessionTokenCookie(
  server: Server,
  authSessionToken: string
): Promise<void> {
  try {
    await server.setCookie?.(
      sessionTokenCookieNames.authSessionToken,
      authSessionToken,
      createCookieOptions(server, authSessionTokenCookieMaxAge)
    )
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

  for (const [key, sessionToken] of Object.entries(sessionTokens) as [SessionTokenKey, string][]) {
    if (server.setCookie === null) {
      headers.append("Set-Cookie", serializeSessionTokenCookie(server, key, sessionToken))
    } else {
      await server.setCookie(
        sessionTokenCookieNames[key],
        sessionToken,
        createCookieOptions(server, getSessionTokenCookieMaxAge(key, sessionToken))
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
    const ended = sessionsEndedBySuccess[actionName]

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

export function serializeSessionTokenCookie(
  server: Server,
  key: SessionTokenKey,
  sessionToken: string
): string {
  const options = createCookieOptions(server, getSessionTokenCookieMaxAge(key, sessionToken))
  const domain = options.domain === undefined ? "" : `; Domain=${options.domain}`
  const secure = options.secure ? "; Secure" : ""

  return `${sessionTokenCookieNames[key]}=${sessionToken}; Max-Age=${options.maxAge}; HttpOnly; SameSite=Lax; Path=/${domain}${secure}`
}

function getSessionTokenCookieMaxAge(key: SessionTokenKey, sessionToken: string): number {
  if (sessionToken === "") {
    return 0
  }

  return key === "authSessionToken" ? authSessionTokenCookieMaxAge : sessionTokenCookieMaxAge
}

function createCookieOptions(server: Server, maxAge: number): CookieOptions {
  return {
    maxAge,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    domain: server.cookieDomain ?? undefined,
    secure: server.https()
  }
}
