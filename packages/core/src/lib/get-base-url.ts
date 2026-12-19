import type { AuthConfig } from "../core/auth-config"
import { AuthConfigError } from "../http/auth-config-error"

// Proxies append; the leftmost is the browser's.
function firstEntry(value: string | null | undefined) {
  const first = value?.split(",")[0]?.trim()
  return first ? first : undefined
}

/** Request origin; forwarded headers only when trusted. */
export function getRequestOrigin(
  requestURL: string,
  headers?: Headers,
  trustProxyHeaders = false
) {
  let url: URL
  try {
    url = new URL(requestURL)
  } catch {
    return undefined
  }
  if (!trustProxyHeaders) return url.origin

  const host = firstEntry(headers?.get("x-forwarded-host")) ?? url.host
  const protocol =
    firstEntry(headers?.get("x-forwarded-proto")) ??
    url.protocol.replace(/:$/, "")
  if (protocol !== "http" && protocol !== "https") return url.origin

  try {
    return new URL(`${protocol}://${host}`).origin
  } catch {
    return url.origin
  }
}

/** `baseURL`, else the request's origin. */
export function getBaseURL(
  config: AuthConfig,
  requestURL?: string,
  headers?: Headers
) {
  if (config.baseURL) return config.baseURL

  const origin = requestURL
    ? getRequestOrigin(requestURL, headers, config.trustedProxyHeaders)
    : undefined
  if (!origin) {
    throw new AuthConfigError(
      "Cannot determine this server's origin: no baseURL is configured and this call carried no request to derive one from. Pass the request's headers and requestURL, or set baseURL."
    )
  }

  return origin
}
