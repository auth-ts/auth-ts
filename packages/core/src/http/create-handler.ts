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
import { splitPathSegments } from "./get-route-param"
import { compileRoutes, matchRoute } from "./match-route"
import { readAction } from "./read-body"

/** A mounted endpoint: what the consumer's framework calls. */
export type AuthHandler = (request: Request) => Promise<Response>

/** Serves `POST /action` and the routes; HEAD gets GET's headers. */
export function createHandler(
  internals: AuthInternals,
  registry: Readonly<Record<string, AnyEndpoint>>
): AuthHandler {
  const actions = new Map<string, AnyEndpoint>()
  for (const endpoint of Object.values(registry)) {
    if (!("action" in endpoint)) continue
    for (const action of [endpoint.action].flat()) actions.set(action, endpoint)
  }
  const routes = compileRoutes(registry)

  return async (request) => {
    const response = await respond(internals, actions, routes, request)

    return request.method === "HEAD" ? new Response(null, response) : response
  }
}

let warnedMissingIpAddress = false

async function respond(
  internals: AuthInternals,
  actions: Map<string, AnyEndpoint>,
  routes: ReturnType<typeof compileRoutes>,
  request: Request
): Promise<Response> {
  const scoped = scopeToRequest(internals, request.headers, request.url)
  const { config } = scoped
  const { pathname } = new URL(request.url)
  let name = `${request.method} ${pathname}`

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
    const segments = splitPathSegments(pathname, config.basePath)
    const isAction = segments?.length === 1 && segments[0] === "action"
    const route = isAction ? null : matchRoute(request, segments, routes)
    if (isAction && request.method !== "POST") {
      throw new AuthApiError("method_not_allowed", {
        headers: new Headers({ allow: "POST" })
      })
    }
    const transport = request.headers.get(SESSION_TRANSPORT_HEADER)
    if (transport !== null && transport !== "bearer" && transport !== "cookie")
      throw new AuthApiError("invalid_field")
    if (isBearerTransport(request.headers)) {
      const headers = new Headers(request.headers)
      headers.delete("cookie")
      request = new Request(request, { headers })
    }
    assertAllowedOrigin(scoped, request)

    const called = isAction ? await readAction(request) : null
    if (called) name = called.action
    const endpoint = called ? actions.get(called.action) : route?.endpoint
    if (
      !endpoint ||
      (endpoint.requires && !requirementMet(config, endpoint.requires))
    ) {
      throw notFound()
    }

    const input = endpoint.parse
      ? await endpoint.parse({
          request,
          values: called?.values ?? {},
          action: called?.action ?? "",
          params: route?.params ?? {},
          internals: scoped
        })
      : undefined
    const result = await endpoint.run(scoped, input as never, called?.action)
    scoped.log.debug("actionSuccessResult", { action: name })

    const headers = responseHeaders(result.headers)
    if (isBearerTransport(request.headers)) headers.delete("set-cookie")

    if (called) {
      headers.set("content-type", "application/json; charset=utf-8")
      return new Response(
        JSON.stringify({
          requestId: scoped.requestId,
          values: result.data === undefined ? {} : result.data
        }),
        { headers }
      )
    }

    const status = result.status ?? 200
    if (result.body !== undefined) {
      return new Response(result.body, { status, headers })
    }
    if (result.data === undefined) {
      return new Response(null, { status, headers })
    }

    headers.set("content-type", "application/json; charset=utf-8")
    return new Response(JSON.stringify(result.data), { status, headers })
  } catch (error) {
    return toErrorResponse(scoped, error, name, request)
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
  action: string,
  request: Request
) {
  const { requestId } = internals
  const headers = responseHeaders(
    isAuthApiError(error) ? error.headers : undefined
  )

  if (isBearerTransport(request.headers)) headers.delete("set-cookie")

  if (isAuthApiError(error)) {
    internals.log.debug("actionErrorResult", {
      action,
      errorCode: error.errorCode
    })

    return errorResponse(error.errorCode, error.status, {
      headers,
      requestId,
      ...(error.retryAfter === undefined
        ? {}
        : { retryAfter: error.retryAfter })
    })
  }

  // Only our own messages are safe
  internals.log.error("requestError", {
    action,
    errorName: errorName(error),
    ...(error instanceof AuthConfigError ? { error: error.message } : {})
  })
  internals.log.debug("requestError", { action, error: String(error) })

  return errorResponse("unexpected_error", ERROR_STATUS.unexpected_error, {
    headers,
    requestId
  })
}
