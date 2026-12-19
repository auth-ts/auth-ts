import type { PasskeyOptions } from "../../core/auth-options"
import { normalizeBasePath } from "../../shared/base-path"
import type { Logger, LogLevel } from "../lib/logger"
import type { SessionStorage } from "../lib/session-storage"
import type { WebauthnAdapter } from "../lib/webauthn"
import type { AuthClientOptions } from "./auth-client-options"

/** {@link AuthClientOptions} with defaults applied. */
export interface AuthClientConfig {
  basePath: string
  baseURL: string
  locale?: string
  sessionStorage?: SessionStorage
  webauthn?: WebauthnAdapter
  passkey: PasskeyOptions
  password: boolean
  logLevel: LogLevel
  logger?: Logger
}

// Loopback, *.localhost and private IPv4 ranges
const LOCAL_HOST =
  /^(.+\.)?localhost$|^127\.0\.0\.1$|^\[::1\]$|^10\.\d+\.\d+\.\d+$|^192\.168\.\d+\.\d+$|^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/

/** Applies defaults. */
export function resolveAuthClientConfig(
  options: AuthClientOptions = {}
): AuthClientConfig {
  if (options.sessionStorage) {
    let url: URL
    try {
      url = new URL(options.baseURL ?? "")
    } catch {
      throw new Error("sessionStorage requires an absolute baseURL.")
    }
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && LOCAL_HOST.test(url.hostname)))
    ) {
      throw new Error(
        "sessionStorage requires an HTTPS origin, or HTTP to a loopback or private network address."
      )
    }
  }
  return {
    basePath: normalizeBasePath(options.basePath ?? "/api/auth"),
    baseURL: options.baseURL?.replace(/\/+$/, "") ?? "",
    ...(options.locale ? { locale: options.locale } : {}),
    ...(options.sessionStorage
      ? { sessionStorage: options.sessionStorage }
      : {}),
    ...(options.webauthn ? { webauthn: options.webauthn } : {}),
    passkey: options.passkey?.relyingPartyId
      ? { relyingPartyId: options.passkey.relyingPartyId }
      : {},
    password: options.password ?? false,
    logLevel: options.logLevel ?? "error",
    ...(options.logger ? { logger: options.logger } : {})
  }
}
