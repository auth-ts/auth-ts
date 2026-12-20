import { AuthApiError } from "./auth-api-error"
import type { AnyEndpoint } from "./define-endpoint"

interface CompiledRoute {
  endpoint: AnyEndpoint
  segments: string[]
}

/** The registry's routes, literal ones first. */
export function compileRoutes(registry: Readonly<Record<string, AnyEndpoint>>) {
  return Object.values(registry)
    .flatMap((endpoint) =>
      "path" in endpoint
        ? [{ endpoint, segments: endpoint.path.split("/").filter(Boolean) }]
        : []
    )
    .sort(
      (left, right) =>
        Number(left.segments.some(isParam)) -
        Number(right.segments.some(isParam))
    )
}

/** Finds the route for a request's segments. */
export function matchRoute(
  request: Request,
  requestSegments: string[] | null,
  routes: CompiledRoute[]
) {
  if (!requestSegments) throw new AuthApiError("not_found")

  for (const route of routes) {
    const params = matchSegments(route.segments, requestSegments)
    if (!params) continue
    const head = "head" in route.endpoint && route.endpoint.head
    if (request.method !== "GET" && !(head && request.method === "HEAD")) {
      throw new AuthApiError("method_not_allowed", {
        headers: new Headers({ allow: head ? "GET, HEAD" : "GET" })
      })
    }

    return { endpoint: route.endpoint, params }
  }

  throw new AuthApiError("not_found")
}

function isParam(segment: string) {
  return segment.startsWith("$")
}

function matchSegments(routeSegments: string[], requestSegments: string[]) {
  if (routeSegments.length !== requestSegments.length) return null

  const params: Record<string, string> = {}

  for (const [index, routeSegment] of routeSegments.entries()) {
    const requestSegment = requestSegments[index]
    if (requestSegment === undefined) return null

    if (isParam(routeSegment)) {
      params[routeSegment.slice(1)] = requestSegment
      continue
    }

    if (routeSegment !== requestSegment) return null
  }

  return params
}
