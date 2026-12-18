import type { AuthErrorBody } from "../../http/error-response"
import { joinBasePath } from "../../shared/base-path"
import { SESSION_TRANSPORT_HEADER } from "../../shared/session-transport"
import type { AuthClientConfig } from "../core/auth-client-config"
import { AuthError, AuthNetworkError } from "./auth-error"
import { decodeToken } from "./decode-token"

/** Per-request options. */
export interface FetchJsonOptions {
  method: "GET" | "POST" | "DELETE"
  path: string
  body?: unknown
  bearer?: string
  authenticated?: boolean
  headers?: Record<string, string>
  // Read-only: the answer ignores the caller
  anyUser?: boolean
}

/** Sends a request and unwraps the response. */
export type FetchJson = <Result>(options: FetchJsonOptions) => Promise<Result>

function subject(token: string | undefined) {
  return token && decodeToken(token)?.claims.sub
}

function userMismatch() {
  return new AuthError(
    "userMismatch",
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

    return {
      code: parsed?.code ?? "internalError",
      message:
        parsed?.message ?? `Request failed with status ${response.status}.`,
      retryAfter: parsed?.retryAfter,
      requestId: parsed?.requestId
    }
  }

  return async <Result>({
    method,
    path,
    body,
    authenticated,
    bearer: providedBearer,
    headers: extraHeaders,
    anyUser
  }: FetchJsonOptions) => {
    const generation = getGeneration()
    const send = async (bearer: string | undefined) => {
      if (authenticated && !anyUser && generation !== getGeneration())
        throw new AuthError(
          "unauthenticated",
          401,
          "The account changed during the request."
        )
      const headers = new Headers(extraHeaders)
      const locale = getLocale()
      if (locale) headers.set("accept-language", locale)
      if (method !== "GET") headers.set("content-type", "application/json")
      if (bearer) headers.set("authorization", `Bearer ${bearer}`)
      if (config.sessionStorage) headers.set(SESSION_TRANSPORT_HEADER, "bearer")

      try {
        return await fetch(
          `${config.baseURL}${joinBasePath(config.basePath, path)}`,
          {
            method,
            headers,
            credentials: config.sessionStorage ? "omit" : "include",
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
          }
        )
      } catch (cause) {
        throw new AuthNetworkError(cause)
      }
    }

    const holder = authenticated && !anyUser && subject(getHeldToken())
    const sent =
      providedBearer ??
      (path === "/token"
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
      failure?.code === "unauthenticated"
    ) {
      if (generation !== getGeneration())
        throw new AuthError(
          "unauthenticated",
          401,
          "The account changed during the request."
        )
      clearToken()
      const renewed = await ensureToken()
      if (!sent || (!anyUser && subject(renewed) !== subject(sent)))
        throw userMismatch()
      response = await send(renewed)
      failure = await readError(response)
    }

    if (failure) {
      throw new AuthError(
        failure.code,
        response.status,
        failure.message,
        failure.retryAfter,
        failure.requestId
      )
    }

    if (response.status === 204) return undefined as Result

    const text = await response.text()
    if (!text) return undefined as Result

    try {
      return JSON.parse(text) as Result
    } catch {
      throw new AuthError(
        "internalError",
        response.status,
        "The server answered with a malformed body."
      )
    }
  }
}
