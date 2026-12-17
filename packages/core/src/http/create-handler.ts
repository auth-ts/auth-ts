import type { AuthInternals } from "../core/auth-internals"
import { scopeToRequest } from "../core/auth-internals"
import { errorName } from "../lib/logger"
import {
  isBearerTransport,
  SESSION_TRANSPORT_HEADER
} from "../shared/session-transport"
import { AuthApiError, isAuthApiError, notFound } from "./auth-api-error"
import { AuthConfigError } from "./auth-config-error"
import { assertAllowedOrigin } from "./check-origin"
import { checkRateLimit } from "./check-rate-limit"
import type { AnyEndpoint } from "./define-endpoint"
import { requirementMet } from "./endpoint-requirement"
import { ERROR_STATUS, errorResponse } from "./error-response"
import { getErrorMessage } from "./get-error-message"
import { matchEndpointParams, pathSegments } from "./match-route"
import { resolveLocale } from "./resolve-locale"

/** A mounted endpoint: what the consumer's framework calls. */
export type AuthHandler = (request: Request) => Promise<Response>

/**
 * Turns an endpoint declaration into an HTTP handler.
 *
 * The one piece of middleware in the package, and the only place HTTP meets the
 * logic. Before: refuse a method the endpoint does not declare, and refuse a
 * state-changing request from an origin this server does not serve. After:
 * serialize a thrown {@link AuthApiError} into the standard envelope in the
 * request's locale.
 *
 * No CORS headers and no preflight: those belong to whatever already answers
 * them for the rest of the application, and an auth mount that carved its own
 * exception out of that policy would be the surprising thing.
 *
 * The method check has to live here and not only in the router: a consumer who
 * mounts `auth.handlers.getToken` on their own route may hand it any
 * method their framework lets through, and an `OPTIONS` would otherwise fall
 * straight into `parse` and `run`.
 *
 * There is no chain and no plugin system. Everything it does is unconditional or
 * driven by configuration, so reading this function tells you everything that
 * happens around every endpoint.
 */
export function createHandler(
  internals: AuthInternals,
  endpoint: AnyEndpoint
): AuthHandler {
  const segments = pathSegments(endpoint.path)
  const dynamic = segments.some((segment) => segment.startsWith("$"))

  return (request) =>
    handleRequest(
      internals,
      endpoint,
      request,
      dynamic ? matchEndpointParams(internals, request, segments) : {}
    )
}

/**
 * Serves one request with one endpoint — the body of every handler.
 *
 * Split from {@link createHandler} so the catch-all can hand over the `params`
 * its router already extracted instead of parsing the URL and matching the
 * path a second time on every request. A directly mounted handler resolves
 * them itself, through the same matcher, so the two mount styles cannot
 * disagree about what a `$param` is.
 */
export async function handleRequest(
  internals: AuthInternals,
  endpoint: AnyEndpoint,
  request: Request,
  params: Record<string, string>
): Promise<Response> {
  const scoped = scopeToRequest(internals, request.headers, request.url)
  const { config } = scoped

  const locale = resolveLocale(
    request.headers.get("accept-language"),
    config.localization
  )

  try {
    const clientIPAddress = request.headers.get(config.ipAddressHeader)
    if (clientIPAddress) {
      await checkRateLimit(
        scoped,
        "requests",
        `request:${clientIPAddress.slice(0, 100)}`
      )
    }
    if (request.method !== endpoint.method) {
      throw new AuthApiError("methodNotAllowed", {
        headers: new Headers({ allow: endpoint.method })
      })
    }
    const transport = request.headers.get(SESSION_TRANSPORT_HEADER)
    if (transport !== null && transport !== "bearer" && transport !== "cookie")
      throw new AuthApiError("invalidField")
    if (isBearerTransport(request.headers)) {
      const headers = new Headers(request.headers)
      headers.delete("cookie")
      request = new Request(request, { headers })
    }
    assertAllowedOrigin(scoped, request)
    if (endpoint.requires && !requirementMet(config, endpoint.requires)) {
      throw notFound()
    }

    const input = endpoint.parse
      ? await endpoint.parse({ request, params, internals: scoped })
      : undefined
    const result = await endpoint.run(scoped, input as never)
    scoped.log.debug("actionSuccessResult", {
      action: `${endpoint.method} ${endpoint.path}`
    })

    const headers = responseHeaders(result.headers)
    if (isBearerTransport(request.headers)) headers.delete("set-cookie")
    const status = result.status ?? 200

    if (result.body !== undefined) {
      return new Response(result.body, { status, headers })
    }

    if (status === 204 || result.data === undefined) {
      return new Response(null, { status, headers })
    }

    headers.set("content-type", "application/json; charset=utf-8")
    return new Response(JSON.stringify(result.data), { status, headers })
  } catch (error) {
    return toErrorResponse(scoped, error, locale, endpoint, request)
  }
}

// Tokens MUST stay out of shared caches.
function responseHeaders(init?: Headers) {
  const headers = new Headers(init)
  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-cache, no-store, must-revalidate")
  }

  return headers
}

/** Serializes a failure into the standard envelope. */
function toErrorResponse(
  internals: ReturnType<typeof scopeToRequest>,
  error: unknown,
  locale: string,
  endpoint: AnyEndpoint,
  request: Request
) {
  const { config, requestId } = internals
  const action = `${endpoint.method} ${endpoint.path}`
  const headers = responseHeaders(
    isAuthApiError(error) ? error.headers : undefined
  )

  if (isBearerTransport(request.headers)) headers.delete("set-cookie")

  if (isAuthApiError(error)) {
    internals.log.debug("actionErrorResult", { action, errorCode: error.code })
    const retryAfter =
      error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }

    return errorResponse(
      error.code,
      error.status,
      getErrorMessage(error.code, locale, config.localization, retryAfter),
      { headers, requestId, ...retryAfter }
    )
  }

  // Only our own messages are safe
  internals.log.error("requestError", {
    action,
    errorName: errorName(error),
    ...(error instanceof AuthConfigError ? { error: error.message } : {})
  })
  internals.log.debug("requestError", { action, error: String(error) })

  return errorResponse(
    "internalError",
    ERROR_STATUS.internalError,
    getErrorMessage("internalError", locale, config.localization),
    { headers, requestId }
  )
}
