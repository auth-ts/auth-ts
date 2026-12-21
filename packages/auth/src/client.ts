import {
  type ActionErrorCode,
  type ActionInput,
  type ActionName,
  type ActionOutput,
  type SessionTokenKey,
  sessionTokenCookieNames,
  sessionsEndedByError,
  sessionsEndedBySuccess,
  verifyingActionSessionTokenKeys
} from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type ActionResult<A extends ActionName> =
  | { ok: true; values: ActionOutput<A> }
  | { ok: false; errorCode: ActionErrorCode<A> }

export interface AuthClient {
  sendAction<A extends ActionName>(action: A, values: ActionInput<A>): Promise<ActionResult<A>>
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
}

const authSessionTokenCookieMaxAge = 60 * 60 * 24 * 30

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath = "/auth" } = options
  if (typeof document !== "undefined") {
    renewAuthSessionTokenCookie()
    document.addEventListener("visibilitychange", renewAuthSessionTokenCookie)
  }

  const actionURL = `${baseURL.replace(/\/$/, "")}${basePath}/action`

  return {
    async sendAction<A extends ActionName>(
      action: A,
      values: ActionInput<A>
    ): Promise<ActionResult<A>> {
      const response = await fetch(actionURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, values })
      })
      if (!response.ok) {
        throw new Error(`Unexpected response status code ${response.status}`)
      }
      const result = (await response.json()) as ActionResult<A>
      updateSessionTokenCookies(action, values, result)
      return result
    }
  }
}

function updateSessionTokenCookies<A extends ActionName>(
  action: A,
  values: ActionInput<A>,
  result: ActionResult<A>
): void {
  if (!result.ok) {
    const sentSessionTokenKeys = Object.keys(values).filter(isSessionTokenKey)
    if (result.errorCode === "invalid_auth_session_token") {
      deleteSessionTokenCookies(sentSessionTokenKeys)
    } else if (
      result.errorCode === "session_mismatch" ||
      /^invalid_\w+_session_token$/.test(result.errorCode)
    ) {
      deleteSessionTokenCookies(sentSessionTokenKeys.filter((key) => key !== "authSessionToken"))
    }
    deleteSessionTokenCookies(sessionsEndedByError[action]?.[result.errorCode] ?? [])
    return
  }

  deleteSessionTokenCookies(sessionsEndedBySuccess[action])
  if ("cancelledAction" in result.values) {
    deleteSessionTokenCookies([verifyingActionSessionTokenKeys[result.values.cancelledAction]])
  }
  for (const [key, value] of Object.entries(result.values)) {
    if (isSessionTokenKey(key)) {
      setCookieWithExpiration(
        sessionTokenCookieNames[key],
        value,
        key === "authSessionToken" ? authSessionTokenCookieMaxAge : 60 * 60 * 24
      )
    }
  }
}

function isSessionTokenKey(key: string): key is SessionTokenKey {
  return key in sessionTokenCookieNames
}

function deleteSessionTokenCookies(keys: readonly SessionTokenKey[]): void {
  for (const key of keys) {
    setCookieWithExpiration(sessionTokenCookieNames[key], "", 0)
  }
}

function renewAuthSessionTokenCookie(): void {
  const authSessionToken = /(?:^|; )auth_session_token=([^;]+)/.exec(document.cookie)?.[1]
  if (authSessionToken !== undefined) {
    setCookieWithExpiration(
      sessionTokenCookieNames.authSessionToken,
      authSessionToken,
      authSessionTokenCookieMaxAge
    )
  }
}

function setCookieWithExpiration(name: string, value: string, maxAge: number): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `${name}=${value}; Max-Age=${maxAge}; SameSite=Lax; Path=/${secure}`
}
