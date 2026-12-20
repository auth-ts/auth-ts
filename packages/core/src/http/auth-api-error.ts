import type { AuthErrorCode } from "./error-response"
import { ERROR_STATUS } from "./error-response"
import { getErrorMessage } from "./get-error-message"

/**
 * The error every action throws when it cannot complete.
 *
 * Over HTTP, the handler answers with its `errorCode`. In-process, catch it
 * and switch on `errorCode`. `.message` is the English text for the code.
 */
export class AuthApiError extends Error {
  /** The stable, machine-readable reason. */
  readonly errorCode: AuthErrorCode
  /** HTTP status, derived from the code unless overridden. */
  readonly status: number
  /** Seconds to wait, for the throttling codes. */
  readonly retryAfter?: number
  /** Headers the HTTP answer must carry, such as a cookie to clear. */
  readonly headers?: Headers

  constructor(
    errorCode: AuthErrorCode,
    options: {
      status?: number
      retryAfter?: number
      headers?: Headers
    } = {}
  ) {
    super(
      getErrorMessage(
        errorCode,
        undefined,
        undefined,
        options.retryAfter === undefined
          ? {}
          : { retryAfter: options.retryAfter }
      )
    )
    this.name = "AuthApiError"
    this.errorCode = errorCode
    this.status = options.status ?? ERROR_STATUS[errorCode]
    if (options.retryAfter !== undefined) this.retryAfter = options.retryAfter
    if (options.headers) this.headers = options.headers
  }
}

/** Narrows an unknown value to `AuthApiError`. */
export function isAuthApiError(error: unknown): error is AuthApiError {
  return error instanceof AuthApiError
}

/** 401 with the `invalid_auth_session_token` code. */
export function unauthenticated() {
  return new AuthApiError("invalid_auth_session_token")
}

/** 404 with the `not_found` code. */
export function notFound() {
  return new AuthApiError("not_found")
}
