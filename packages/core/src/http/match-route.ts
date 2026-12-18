import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "./auth-api-error"
import type { AnyEndpoint } from "./define-endpoint"
import { splitPathSegments } from "./get-route-param"

/** A matched endpoint and its path params. */
export interface RouteMatch {
  endpoint: AnyEndpoint
  params: Record<string, string>
}

interface CompiledRoute {
  endpoint: AnyEndpoint
  segments: string[]
  isDynamic: boolean
}

/** A route path as its non-empty segments. */
export function pathSegments(path: string) {
  return path.split("/").filter((segment) => segment.length > 0)
}

/** Precompiles the endpoint registry, literal routes first. */
export function compileRoutes(registry: Readonly<Record<string, AnyEndpoint>>) {
  return Object.values(registry)
    .map<CompiledRoute>((endpoint) => {
      const segments = pathSegments(endpoint.path)
      return {
        endpoint,
        segments,
        isDynamic: segments.some((segment) => segment.startsWith("$"))
      }
    })
    .sort((left, right) => Number(left.isDynamic) - Number(right.isDynamic))
}

/** Finds the endpoint for a request. */
export function matchRoute(
  internals: AuthInternals,
  request: Request,
  routes: CompiledRoute[]
): RouteMatch {
  const { pathname } = new URL(request.url)
  const requestSegments = splitPathSegments(pathname, internals.config.basePath)
  if (!requestSegments) throw new AuthApiError("notFound")

  const allowed = new Set<string>()

  for (const route of routes) {
    const params = matchSegments(route.segments, requestSegments)
    if (!params) continue

    if (!methodMatches(route.endpoint, request)) {
      allowed.add(route.endpoint.method)
      if (route.endpoint.method === "GET") allowed.add("HEAD")
      continue
    }

    return { endpoint: route.endpoint, params }
  }

  throw new AuthApiError(
    allowed.size ? "methodNotAllowed" : "notFound",
    allowed.size
      ? { headers: new Headers({ allow: [...allowed].join(", ") }) }
      : {}
  )
}

/** HEAD serves GET endpoints. */
export function methodMatches(endpoint: AnyEndpoint, request: Request) {
  return (
    request.method === endpoint.method ||
    (request.method === "HEAD" && endpoint.method === "GET")
  )
}

function matchSegments(routeSegments: string[], requestSegments: string[]) {
  if (routeSegments.length !== requestSegments.length) return null

  const params: Record<string, string> = {}

  for (const [index, routeSegment] of routeSegments.entries()) {
    const requestSegment = requestSegments[index]
    if (requestSegment === undefined) return null

    if (routeSegment.startsWith("$")) {
      params[routeSegment.slice(1)] = requestSegment
      continue
    }

    if (routeSegment !== requestSegment) return null
  }

  return params
}

/** One endpoint's `$params` from a request URL. */
export function matchEndpointParams(
  internals: AuthInternals,
  request: Request,
  routeSegments: string[]
) {
  const { pathname } = new URL(request.url)
  const requestSegments = splitPathSegments(pathname, internals.config.basePath)
  if (!requestSegments) return {}

  return matchSegments(routeSegments, requestSegments) ?? {}
}
