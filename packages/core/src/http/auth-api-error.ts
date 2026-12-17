import type { AuthErrorCode } from "./error-response"
import { ERROR_STATUS } from "./error-response"
import { getErrorMessage } from "./get-error-message"

/**
 * The error every endpoint throws when it cannot complete.
 *
 * Over HTTP, the handler sends it as the error envelope in the request's
 * locale. In-process, catch it and switch on `code`. `.message` defaults to
 * the English text for the code.
 */
export class AuthApiError extends Error {
  /** The stable, machine-readable reason. */
  readonly code: AuthErrorCode
  /** HTTP status, derived from the code unless overridden. */
  readonly status: number
  /** Seconds to wait, for the throttling codes. */
  readonly retryAfter?: number
  /** Headers the HTTP answer must carry, such as a cookie to clear. */
  readonly headers?: Headers

  constructor(
    code: AuthErrorCode,
    options: {
      status?: number
      retryAfter?: number
      message?: string
      headers?: Headers
    } = {}
  ) {
    super(
      options.message ??
        getErrorMessage(
          code,
          undefined,
          undefined,
          options.retryAfter === undefined
            ? {}
            : { retryAfter: options.retryAfter }
        )
    )
    this.name = "AuthApiError"
    this.code = code
    this.status = options.status ?? ERROR_STATUS[code]
    if (options.retryAfter !== undefined) this.retryAfter = options.retryAfter
    if (options.headers) this.headers = options.headers
  }
}

/** Narrows an unknown value to `AuthApiError`. */
export function isAuthApiError(error: unknown): error is AuthApiError {
  return error instanceof AuthApiError
}

/** 401 with the `unauthenticated` code. */
export function unauthenticated() {
  return new AuthApiError("unauthenticated")
}

/** 404 with the `notFound` code. */
export function notFound() {
  return new AuthApiError("notFound")
}
