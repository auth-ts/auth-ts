import type { AuthInternals } from "../core/auth-internals"
import { scopeToRequest } from "../core/auth-internals"
import { getIpAddress } from "../lib/ip-address"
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
import { matchEndpointParams, methodMatches, pathSegments } from "./match-route"
import { resolveLocale } from "./resolve-locale"

/** A mounted endpoint: what the consumer's framework calls. */
export type AuthHandler = (request: Request) => Promise<Response>

/** Wraps an endpoint as an HTTP handler. */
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

let warnedMissingIpAddress = false

/** Serves one request with one endpoint; HEAD gets GET's headers. */
export async function handleRequest(
  internals: AuthInternals,
  endpoint: AnyEndpoint,
  request: Request,
  params: Record<string, string>,
  routeError?: AuthApiError
): Promise<Response> {
  const response = await respond(
    internals,
    endpoint,
    request,
    params,
    routeError
  )

  return request.method === "HEAD" ? new Response(null, response) : response
}

async function respond(
  internals: AuthInternals,
  endpoint: AnyEndpoint,
  request: Request,
  params: Record<string, string>,
  routeError?: AuthApiError
): Promise<Response> {
  const scoped = scopeToRequest(internals, request.headers, request.url)
  const { config } = scoped

  const locale = resolveLocale(
    request.headers.get("accept-language"),
    config.localization
  )

  try {
    const clientIPAddress = getIpAddress(
      request.headers,
      config.ipAddressHeader
    )
    if (clientIPAddress) {
      await checkRateLimit(
        scoped,
        "requests",
        `request:${clientNetwork(clientIPAddress)}`
      )
    } else if (!warnedMissingIpAddress) {
      warnedMissingIpAddress = true
      scoped.log.warn("no client IP in ipAddressHeader; no per-IP limit", {
        header: config.ipAddressHeader
      })
    }
    if (routeError) throw routeError
    if (!methodMatches(endpoint, request)) {
      throw new AuthApiError("methodNotAllowed", {
        headers: new Headers({
          allow: endpoint.method === "GET" ? "GET, HEAD" : endpoint.method
        })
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

function clientNetwork(address: string) {
  if (!address.includes(":")) return address
  const [head = "", tail] = address
    .replace(
      /(\d+)\.(\d+)\.(\d+)\.(\d+)$/,
      (_, a, b, c, d) =>
        `${(Number(a) * 256 + Number(b)).toString(16)}:${(Number(c) * 256 + Number(d)).toString(16)}`
    )
    .split("::")
  const left = head ? head.split(":") : []
  const right = tail ? tail.split(":") : []
  const groups = [
    ...left,
    ...Array<string>(8 - left.length - right.length).fill("0"),
    ...right
  ].map((group) => Number.parseInt(group, 16))
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xffff
  ) {
    const [high = 0, low = 0] = groups.slice(6)
    return [high >> 8, high & 255, low >> 8, low & 255].join(".")
  }

  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`
}

// Tokens MUST stay out of shared caches.
function responseHeaders(init?: Headers) {
  const headers = new Headers(init)
  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-cache, no-store, must-revalidate")
  }

  return headers
}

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
