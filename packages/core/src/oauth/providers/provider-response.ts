import { AuthApiError } from "../../http/auth-api-error"

/** Bounds every provider call; stalls become outages. */
export const PROVIDER_DEADLINE_MS = 10_000

/** GitHub throttles with 403, not only 429. */
export function isProviderUnavailable(response: Response) {
  if (response.status >= 500 || response.status === 429) return true

  return (
    response.status === 403 &&
    (response.headers.get("x-ratelimit-remaining") === "0" ||
      response.headers.has("retry-after"))
  )
}

/** Maps a non-2xx to unavailable or rejected. */
export function providerRejected(response: Response) {
  return isProviderUnavailable(response)
    ? new AuthApiError("provider_unavailable")
    : new AuthApiError("provider_rejected")
}
