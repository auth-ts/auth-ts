import type { PasskeyOptions } from "../../core/auth-options"
import type { Logger, LogLevel } from "../lib/logger"
import type { SessionStorage } from "../lib/session-storage"
import type { WebauthnAdapter } from "../lib/webauthn"

/** Options accepted by `createAuthClient`. */
export interface AuthClientOptions {
  /**
   * Where the auth server is mounted. Match the server's `basePath`.
   * @default "/api/auth"
   */
  basePath?: string
  /** Browser cookies require the same registrable domain. */
  baseURL?: string
  /** Sent as `Accept-Language`, replacing the browser's. */
  locale?: string
  /** Use native secure storage; omit in browsers. */
  sessionStorage?: SessionStorage
  /** Native passkey API; omit in browsers. */
  webauthn?: WebauthnAdapter
  /** Match the server's `passkey` option. */
  passkey?: PasskeyOptions
  /**
   * Set when the server has `password` on.
   * @default false
   */
  password?: boolean
  /**
   * Minimum level logged.
   * @default "error"
   */
  logLevel?: LogLevel
  /**
   * Log sink.
   * @default console
   */
  logger?: Logger
}
