import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import {
  normalizePhone,
  verifyAccountIdentifierEmailPattern
} from "../lib/normalize-identifiers"

/** A stored identifier, tagged with its channel. */
export interface CodeIdentifier {
  kind: "email" | "phoneNumber"
  value: string
}

/** Body shared by send-code and code. */
export interface IdentifierBody {
  email?: unknown
  phoneNumber?: unknown
}

/** Exactly one deliverable identifier from a body. */
export function resolveCodeIdentifier(
  internals: AuthInternals,
  body: IdentifierBody
): CodeIdentifier {
  const hasEmail = typeof body.email === "string" && body.email.length > 0
  const hasPhone =
    typeof body.phoneNumber === "string" && body.phoneNumber.trim().length > 0

  if (hasEmail === hasPhone) {
    throw new AuthApiError("invalidField")
  }

  if (hasEmail) {
    if (!internals.config.email) throw new AuthApiError("channelNotConfigured")
    const value = body.email as string
    if (!verifyAccountIdentifierEmailPattern(value)) {
      throw new AuthApiError("invalidEmail")
    }
    return { kind: "email", value }
  }

  if (!internals.config.sms) throw new AuthApiError("channelNotConfigured")

  return {
    kind: "phoneNumber",
    value: normalizePhone(body.phoneNumber as string)
  }
}

/** The user's code channel; `null` for guests. */
export function accountIdentifier(
  user: Pick<AuthUser, "email" | "phoneNumber">
): CodeIdentifier | null {
  if (user.email) {
    return { kind: "email", value: user.email }
  }
  if (user.phoneNumber) return { kind: "phoneNumber", value: user.phoneNumber }
  return null
}
