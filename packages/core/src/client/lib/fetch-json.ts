import type { AuthErrorBody } from "../../http/error-response"
import { joinBasePath } from "../../shared/base-path"
import { builtInErrorMessages } from "../../shared/error-messages"
import { SESSION_TRANSPORT_HEADER } from "../../shared/session-transport"
import type { AuthClientConfig } from "../core/auth-client-config"
import { AuthError, AuthNetworkError } from "./auth-error"
import { decodeToken } from "./decode-token"

/** Per-request options. */
export interface FetchJsonOptions {
  action: string
  values?: object
  bearer?: string
  authenticated?: boolean
  headers?: Record<string, string>
}

/** Sends an action and unwraps its `values`. */
export type FetchJson = <Result>(options: FetchJsonOptions) => Promise<Result>

function subject(token: string | undefined) {
  return token && decodeToken(token)?.claims.sub
}

function userMismatch() {
  return new AuthError(
    "user_mismatch",
    403,
    "The account changed during the request."
  )
}

/** Builds the client's JSON fetcher. */
export function createFetchJson(
  config: AuthClientConfig,
  getLocale: () => string | undefined,
  getHeldToken: () => string | undefined,
  ensureToken: () => Promise<string>,
  clearToken: () => void,
  getGeneration: () => number
): FetchJson {
  const readError = async (response: Response) => {
    if (response.ok) return null

    const parsed = (await response
      .json()
      .catch(() => null)) as AuthErrorBody | null

    const errorCode = parsed?.errorCode ?? "unexpected_error"
    return {
      errorCode,
      message:
        builtInErrorMessages[errorCode]?.replaceAll(
          "{retryAfter}",
          String(parsed?.retryAfter)
        ) ?? `Request failed with status ${response.status}.`,
      retryAfter: parsed?.retryAfter,
      requestId: parsed?.requestId
    }
  }

  return async <Result>({
    action,
    values = {},
    authenticated,
    bearer: providedBearer,
    headers: extraHeaders
  }: FetchJsonOptions) => {
    const generation = getGeneration()
    const send = async (bearer: string | undefined) => {
      if (authenticated && generation !== getGeneration())
        throw new AuthError(
          "invalid_auth_session_token",
          401,
          "The account changed during the request."
        )
      const headers = new Headers(extraHeaders)
      const locale = getLocale()
      if (locale) headers.set("accept-language", locale)
      headers.set("content-type", "application/json")
      if (bearer) headers.set("authorization", `Bearer ${bearer}`)
      if (config.sessionStorage) headers.set(SESSION_TRANSPORT_HEADER, "bearer")

      try {
        return await fetch(
          `${config.baseURL}${joinBasePath(config.basePath, "/action")}`,
          {
            method: "POST",
            headers,
            credentials: config.sessionStorage ? "omit" : "include",
            body: JSON.stringify({ action, values })
          }
        )
      } catch (cause) {
        throw new AuthNetworkError(cause)
      }
    }

    const holder = authenticated && subject(getHeldToken())
    const sent =
      providedBearer ??
      (action === "get_access_token"
        ? undefined
        : authenticated
          ? await ensureToken()
          : getHeldToken())
    if (holder && subject(sent) !== holder) throw userMismatch()
    let response = await send(sent)
    let failure = await readError(response)

    // Other 401s judge the request; never resend.
    if (
      authenticated &&
      providedBearer === undefined &&
      failure?.errorCode === "invalid_auth_session_token"
    ) {
      if (generation !== getGeneration())
        throw new AuthError(
          "invalid_auth_session_token",
          401,
          "The account changed during the request."
        )
      clearToken()
      const renewed = await ensureToken()
      if (!sent || subject(renewed) !== subject(sent)) throw userMismatch()
      response = await send(renewed)
      failure = await readError(response)
    }

    if (failure) {
      throw new AuthError(
        failure.errorCode,
        response.status,
        failure.message,
        failure.retryAfter,
        failure.requestId
      )
    }

    try {
      return ((await response.json()) as { values: Result }).values
    } catch {
      throw new AuthError(
        "unexpected_error",
        response.status,
        "The server answered with a malformed body."
      )
    }
  }
}
