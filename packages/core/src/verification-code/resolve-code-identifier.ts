import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import {
  normalizePhone,
  verifyAccountIdentifierEmailAddressPattern
} from "../lib/normalize-identifiers"

/** A stored identifier, tagged with its channel. */
export interface CodeIdentifier {
  kind: "emailAddress" | "phoneNumber"
  value: string
}

/** Body shared by send-code and code. */
export interface IdentifierBody {
  emailAddress?: unknown
  phoneNumber?: unknown
}

/** Exactly one deliverable identifier from a body. */
export function resolveCodeIdentifier(
  internals: AuthInternals,
  body: IdentifierBody
): CodeIdentifier {
  const hasEmail =
    typeof body.emailAddress === "string" && body.emailAddress.length > 0
  const hasPhone =
    typeof body.phoneNumber === "string" && body.phoneNumber.trim().length > 0

  if (hasEmail === hasPhone) {
    throw new AuthApiError("invalidField", {
      message: "Provide exactly one of emailAddress or phoneNumber."
    })
  }

  if (hasEmail) {
    if (!internals.config.email) throw new AuthApiError("channelNotConfigured")
    const value = body.emailAddress as string
    if (!verifyAccountIdentifierEmailAddressPattern(value)) {
      throw new AuthApiError("invalidEmailAddress")
    }
    return { kind: "emailAddress", value }
  }

  if (!internals.config.sms) throw new AuthApiError("channelNotConfigured")

  try {
    return {
      kind: "phoneNumber",
      value: normalizePhone(body.phoneNumber as string)
    }
  } catch (error) {
    throw new AuthApiError("invalidField", {
      message: (error as Error).message
    })
  }
}

/** The user's code channel; `null` for guests. */
export function accountIdentifier(
  user: Pick<AuthUser, "emailAddress" | "phoneNumber">
): CodeIdentifier | null {
  if (user.emailAddress) {
    return { kind: "emailAddress", value: user.emailAddress }
  }
  if (user.phoneNumber) return { kind: "phoneNumber", value: user.phoneNumber }
  return null
}
