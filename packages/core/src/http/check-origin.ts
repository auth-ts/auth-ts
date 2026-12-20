import type { AuthConfig } from "../core/auth-config"
import type { AuthInternals } from "../core/auth-internals"
import { getRequestOrigin } from "../lib/get-base-url"
import { isBearerTransport } from "../shared/session-transport"
import { AuthApiError } from "./auth-api-error"

/** Side-effect-free methods, exempt from origin checks. */
export const SAFE_METHODS = new Set(["GET", "HEAD"])

function originOf(url: string) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function isAllowedOrigin(config: AuthConfig, request: Request, origin: string) {
  return (
    origin === originOf(request.url) ||
    origin ===
      getRequestOrigin(
        request.url,
        request.headers,
        config.trustedProxyHeaders
      ) ||
    (configuredOrigins(config).has(origin) && !origin.startsWith("android:"))
  )
}

const configuredOriginsByConfig = new WeakMap<AuthConfig, Set<string>>()

/** Configured origins, cached per config. */
export function configuredOrigins(config: AuthConfig) {
  const cached = configuredOriginsByConfig.get(config)
  if (cached) return cached

  const origins = new Set<string>()
  const base = config.baseURL ? originOf(config.baseURL) : null
  if (base) origins.add(base)
  for (const trusted of config.trustedOrigins) {
    origins.add(trusted)
    const parsed = originOf(trusted)
    // Opaque origins serialize to "null"
    if (parsed && parsed !== "null") origins.add(parsed)
  }
  configuredOriginsByConfig.set(config, origins)
  return origins
}

/** Ambient cookies require trusted browser origins. */
export function assertAllowedOrigin(
  internals: AuthInternals,
  request: Request
) {
  if (SAFE_METHODS.has(request.method)) return

  // Lucia's auth_session.ts, 0BSD
  const explicitOrigin = request.headers.get("origin")
  if (
    isBearerTransport(request.headers) &&
    explicitOrigin !== null &&
    !isAllowedOrigin(internals.config, request, explicitOrigin)
  )
    throw new AuthApiError("forbidden_origin")

  const secFetchSiteHeader = request.headers.get("Sec-Fetch-Site")
  if (secFetchSiteHeader !== "same-origin") {
    const origin = request.headers.get("origin")
    if (
      origin === null
        ? !isBearerTransport(request.headers)
        : !isAllowedOrigin(internals.config, request, origin)
    ) {
      internals.log.warn("refused a request that is not same-origin", {
        secFetchSite: secFetchSiteHeader,
        origin
      })
      throw new AuthApiError("forbidden_origin")
    }
  }

  const contentType = request.headers.get("content-type")
  if (contentType === null) return
  const [mediaType = "", ...parameters] = contentType.split(";")
  const charset = parameters
    .map((parameter) => parameter.trim().split("="))
    .find(([name]) => name?.trim().toLowerCase() === "charset")?.[1]
    ?.trim()
    .replace(/^"(.*)"$/, "$1")
  if (
    mediaType.trim().toLowerCase() !== "application/json" ||
    (charset !== undefined && charset.toLowerCase() !== "utf-8")
  ) {
    internals.log.warn("refused a request whose content type is not JSON", {
      contentType: mediaType.trim()
    })
    throw new AuthApiError("unsupported_media_type")
  }
}
