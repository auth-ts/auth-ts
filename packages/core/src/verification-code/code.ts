import type { AuthVerification } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import type { SendCodeContext } from "../core/auth-options"
import { AuthApiError } from "../http/auth-api-error"
import { checkRateLimit } from "../http/check-rate-limit"
import { resolveLocale } from "../http/resolve-locale"
import { randomCode } from "../lib/generate-random"
import {
  constantTimeEqual,
  generateHashingSalt,
  hashCode,
  hexToBytes,
  toHex
} from "../lib/hash"
import type { TokenFlow } from "./flow"
import { invalidSessionToken } from "./flow"
import type { CodeIdentifier } from "./resolve-code-identifier"

/** A new code and its stored columns, address included. */
export async function generateCode(
  internals: AuthInternals,
  identifier: CodeIdentifier
) {
  const { alphabet, length } = internals.config.verificationCode
  const code = randomCode(alphabet, length)
  const salt = generateHashingSalt()

  return {
    code,
    stored: {
      [identifier.kind]: identifier.value,
      codeHash: toHex(await hashCode(internals.config.hash, code, salt)),
      codeSalt: toHex(salt)
    }
  }
}

/** Refuses a body without a code. */
export function requireCode(code: unknown) {
  if (typeof code !== "string" || code.length === 0) {
    throw new AuthApiError("invalid_field")
  }

  return code
}

/** Checks a code; returns the claim condition. */
export async function verifyCode(
  internals: AuthInternals,
  flow: AuthVerification & { verifyingAction: TokenFlow },
  input: string,
  guessKey: string,
  failed: string,
  tags: Record<string, unknown>,
  limit: "guesses" | "addressGuesses" | "resetGuesses" = "guesses"
) {
  const { codeHash: hash, codeSalt: salt } = flow
  if (!hash || !salt) throw invalidSessionToken(flow)

  await checkRateLimit(internals, limit, guessKey)

  const code = input.replaceAll(" ", "").replaceAll("-", "").toUpperCase()
  const correct = constantTimeEqual(
    await hashCode(internals.config.hash, code, hexToBytes(salt)),
    hexToBytes(hash)
  )
  if (!correct) {
    internals.log.info(failed, tags)
    throw new AuthApiError(
      !flow.verifyingActionId &&
        (flow.verifyingAction === "email_address_update" ||
          flow.verifyingAction === "phone_number_update")
        ? "incorrect_verification_code"
        : flow.phoneNumber
          ? "incorrect_phone_code"
          : "incorrect_email_code"
    )
  }

  return { codeHash: { eq: hash } }
}

/** Delivers a code by email or text. */
export async function sendCode(
  internals: AuthInternals,
  identifier: CodeIdentifier,
  code: string,
  purpose: SendCodeContext["purpose"],
  headers: Headers
) {
  const { config } = internals
  const half = Math.ceil(code.length / 2)
  const context = {
    code,
    formattedCode: `${code.slice(0, half)}-${code.slice(half)}`,
    locale: resolveLocale(headers.get("accept-language"), config.localization),
    purpose,
    headers
  }

  if (identifier.kind === "email") {
    if (!config.email) throw new AuthApiError("channel_not_configured")
    await config.email.sendCode({ ...context, email: identifier.value })
    internals.log.info("requestEmail", {
      email: identifier.value,
      emailType: purpose
    })
  } else {
    if (!config.sms) throw new AuthApiError("channel_not_configured")
    await config.sms.sendCode({ ...context, phoneNumber: identifier.value })
    internals.log.info("requestSms", {
      phoneNumber: identifier.value,
      smsType: purpose
    })
  }
}
