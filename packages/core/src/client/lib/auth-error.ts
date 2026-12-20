import type { AuthErrorCode } from "../../http/error-response"

/**
 * A failure returned by the auth server.
 *
 * Switch on `errorCode`. The message is English and may change.
 */
export class AuthError extends Error {
  /** The stable, machine-readable reason. */
  readonly errorCode: AuthErrorCode
  /** The HTTP status. */
  readonly status: number
  /** Seconds to wait, present on `rate_limited`. Render a countdown. */
  readonly retryAfter?: number
  /** Names the request in the server's logs. */
  readonly requestId?: string

  constructor(
    errorCode: AuthErrorCode,
    status: number,
    message: string,
    retryAfter?: number,
    requestId?: string
  ) {
    super(message)
    this.name = "AuthError"
    this.errorCode = errorCode
    this.status = status
    if (retryAfter !== undefined) this.retryAfter = retryAfter
    if (requestId !== undefined) this.requestId = requestId
  }
}

/**
 * The request never reached the server.
 *
 * It says nothing about the session, so keep local state.
 */
export class AuthNetworkError extends Error {
  constructor(cause: unknown) {
    super("The authentication request could not be sent.")
    this.name = "AuthNetworkError"
    this.cause = cause
  }
}

/** Narrows an unknown caught value to {@link AuthError}. */
export function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError
}
