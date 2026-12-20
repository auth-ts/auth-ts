import type { AuthConfig } from "../core/auth-config"
import { getBaseURL } from "../lib/get-base-url"
import { joinBasePath } from "../shared/base-path"

/** Providers require this exact `redirect_uri` back. */
export function getCallbackURL(
  config: AuthConfig,
  provider: string,
  requestURL?: string,
  headers?: Headers
) {
  const baseURL = getBaseURL(config, requestURL, headers)
  return `${baseURL}${joinBasePath(config.basePath, `/callback/${provider}`)}`
}
