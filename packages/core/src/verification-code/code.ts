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
import type { CodeIdentifier } from "./resolve-code-identifier"

/** A new code and its stored columns. */
export async function generateCode(
  internals: AuthInternals,
  kind: CodeIdentifier["kind"]
) {
  const { alphabet, length } = internals.config.verificationCode
  const code = randomCode(alphabet, length)
  const salt = generateHashingSalt()
  const hash = toHex(await hashCode(internals.config.hash, code, salt))

  return {
    code,
    stored:
      kind === "emailAddress"
        ? { emailCodeHash: hash, emailCodeSalt: toHex(salt) }
        : { phoneCodeHash: hash, phoneCodeSalt: toHex(salt) }
  }
}

/** Refuses a body without a code. */
export function requireCode(code: unknown) {
  if (typeof code !== "string" || code.length === 0) {
    throw new AuthApiError("invalidField", { message: "A code is required." })
  }

  return code
}

/** Checks a code; returns the claim condition. */
export async function verifyCode(
  internals: AuthInternals,
  flow: AuthVerification,
  input: string,
  guessKey: string,
  failed: string,
  tags: Record<string, unknown>,
  limit: "guesses" | "addressGuesses" | "resetGuesses" = "guesses"
) {
  const hash = flow.emailCodeHash ?? flow.phoneCodeHash
  const salt = flow.emailCodeSalt ?? flow.phoneCodeSalt
  if (!hash || !salt) throw new AuthApiError("invalidCode")

  await checkRateLimit(internals, limit, guessKey)

  const code = input.replaceAll(" ", "").replaceAll("-", "").toUpperCase()
  const correct = constantTimeEqual(
    await hashCode(internals.config.hash, code, hexToBytes(salt)),
    hexToBytes(hash)
  )
  if (!correct) {
    internals.log.info(failed, tags)
    throw new AuthApiError("incorrectCode")
  }

  return flow.emailCodeHash
    ? { emailCodeHash: { eq: hash } }
    : { phoneCodeHash: { eq: hash } }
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

  if (identifier.kind === "emailAddress") {
    if (!config.email) throw new AuthApiError("channelNotConfigured")
    await config.email.sendCode({ ...context, emailAddress: identifier.value })
    internals.log.info("requestEmail", {
      emailAddress: identifier.value,
      emailType: purpose
    })
  } else {
    if (!config.sms) throw new AuthApiError("channelNotConfigured")
    await config.sms.sendCode({ ...context, phoneNumber: identifier.value })
    internals.log.info("requestSms", {
      phoneNumber: identifier.value,
      smsType: purpose
    })
  }
}
