import type {
  AdditionalFieldsSchema,
  AuthUser,
  AuthWhere
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { checkRateLimit } from "../http/check-rate-limit"
import { resolveLocale } from "../http/resolve-locale"
import { defer } from "../lib/defer"
import {
  constantTimeEqual,
  generateHashingSalt,
  hashCode,
  hexToBytes,
  toHex
} from "../lib/hash"

/** OpenAPI schema of a password being set. */
export const NEW_PASSWORD_SCHEMA = {
  type: "string",
  description:
    "10 to 100 printable ASCII characters, no space at either end, and not in a known breach."
} as const

/** Whether no known breach holds the password. */
export async function verifyUserPasswordStrength(password: string) {
  const passwordHash = toHex(
    await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password))
  )
  const hashPrefix = passwordHash.slice(0, 5)
  const url = `https://api.pwnedpasswords.com/range/${hashPrefix}`
  const response = await fetch(url)
  if (response.status !== 200) {
    throw new Error(`received status code ${response.status} from ${url}`)
  }
  for (const line of (await response.text()).split("\n")) {
    if (passwordHash === hashPrefix + line.slice(0, 35).toLowerCase()) {
      return false
    }
  }

  return true
}

function verifyUserPasswordPattern(password: string) {
  return (
    password.length >= 10 &&
    password.length <= 100 &&
    /^[ -~]*$/.test(password) &&
    !password.startsWith(" ") &&
    !password.endsWith(" ")
  )
}

async function hashUserPassword(password: string, cost: number) {
  const salt = generateHashingSalt()

  return {
    passwordHash: `${cost}$${toHex(await hashCode(password, salt, 2 ** cost))}`,
    passwordSalt: toHex(salt)
  }
}

/** Checks a new password and hashes it. */
export async function createUserPassword(
  internals: AuthInternals,
  password: unknown
) {
  if (typeof password !== "string") {
    throw new AuthApiError("invalidField", {
      message: "A password is required."
    })
  }
  if (!verifyUserPasswordPattern(password)) {
    throw new AuthApiError("invalidPassword")
  }
  if (!(await internals.config.password.verifyPasswordStrength(password))) {
    throw new AuthApiError("weakPassword")
  }

  return hashUserPassword(password, internals.config.password.cost)
}

/** Checks a password against the matching user's, if any. */
export async function verifyUserPassword(
  internals: AuthInternals,
  where: AuthWhere<"date", AdditionalFieldsSchema, "users">,
  password: unknown
) {
  if (typeof password !== "string") {
    throw new AuthApiError("invalidField", {
      message: "A password is required."
    })
  }
  // internals.db hides the password columns
  const [stored] = await internals.config.db.select({
    table: "users",
    where,
    limit: 1,
    orderBy: { id: "asc" }
  })
  if (!stored) return null
  await checkRateLimit(
    internals,
    `password:${stored.id}`,
    internals.config.rateLimit.passwords
  )

  const [passwordHash, cost, hash] =
    stored.passwordHash?.match(/^(1[2-9]|20)\$([0-9a-f]{64})$/) ?? []
  if (!passwordHash || !cost || !hash || !stored.passwordSalt) {
    return { userId: stored.id, correct: false }
  }
  const correct = constantTimeEqual(
    await hashCode(
      password,
      hexToBytes(stored.passwordSalt),
      2 ** Number(cost)
    ),
    hexToBytes(hash)
  )
  if (correct && Number(cost) < internals.config.password.cost) {
    try {
      await internals.db.update({
        table: "users",
        where: { id: { eq: stored.id }, passwordHash: { eq: passwordHash } },
        values: await hashUserPassword(password, internals.config.password.cost)
      })
    } catch (error) {
      internals.log.error("password rehash failed", {
        userId: stored.id,
        error: String(error)
      })
    }
  }

  return { userId: stored.id, correct }
}

/** Tells the account its password changed. */
export function notifyPasswordUpdated(
  internals: AuthInternals,
  user: AuthUser,
  headers: Headers
) {
  const send = internals.config.email?.sendPasswordUpdatedNotification
  const { emailAddress } = user
  if (!send || !emailAddress) return

  return defer(
    internals,
    "password updated notification",
    Promise.resolve().then(async () => {
      await send({
        emailAddress,
        user,
        locale: resolveLocale(
          headers.get("accept-language"),
          internals.config.localization
        ),
        headers
      })
      internals.log.info("requestEmail", {
        emailAddress,
        emailType: "passwordUpdatedNotification"
      })
    })
  )
}
