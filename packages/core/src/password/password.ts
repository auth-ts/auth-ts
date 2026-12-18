import type {
  AdditionalFieldsSchema,
  AuthUser,
  AuthWhere,
  AuthWrite
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { checkRateLimit } from "../http/check-rate-limit"
import { resolveLocale } from "../http/resolve-locale"
import { defer } from "../lib/defer"
import type { HashParameters } from "../lib/hash"
import {
  constantTimeEqual,
  generateHashingSalt,
  hasBuiltinArgon2id,
  hashCode,
  hexToBytes,
  toHex
} from "../lib/hash"
import { insertRow, stampRow } from "../lib/insert-row"
import type { LeveledLogger } from "../lib/logger"
import { errorName } from "../lib/logger"
import { stampAfter, unchangedSince } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"
import { writeAll } from "../lib/write-all"

/** OpenAPI schema of a password being set. */
export const NEW_PASSWORD_SCHEMA = {
  type: "string",
  description:
    "10 to 100 printable ASCII characters, no space at either end, and not in a known breach."
} as const

const BREACH_CHECK_TIMEOUT = 5_000

/** Whether no known breach holds the password. */
export async function verifyUserPasswordStrength(
  password: string,
  log: LeveledLogger
) {
  const passwordHash = toHex(
    await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password))
  )
  const hashPrefix = passwordHash.slice(0, 5)
  let body: string
  try {
    const response = await fetch(
      `https://api.pwnedpasswords.com/range/${hashPrefix}`,
      { signal: AbortSignal.timeout(BREACH_CHECK_TIMEOUT) }
    )
    if (response.status !== 200) {
      await response.body?.cancel()
      log.warn("password breach check unavailable", {
        status: response.status
      })
      return true
    }
    body = await response.text()
  } catch (error) {
    log.warn("password breach check unavailable", {
      errorName: errorName(error)
    })
    return true
  }
  for (const line of body.split("\n")) {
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

/** Checks a new password against the rules. */
export async function verifyNewUserPassword(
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
  const { verifyPasswordStrength } = internals.config.password
  const strong = verifyPasswordStrength
    ? await verifyPasswordStrength(password)
    : await verifyUserPasswordStrength(password, internals.log)
  if (!strong) throw new AuthApiError("weakPassword")

  return password
}

/** Hashes a checked password, newly salted. */
export async function hashUserPassword(
  internals: AuthInternals,
  password: string
) {
  const { hash } = internals.config
  const salt = generateHashingSalt()
  const parameters =
    hash.algorithm === "scrypt"
      ? `scrypt$${hash.cost}`
      : `argon2id$m=${hash.memory},t=3,p=1`

  return {
    passwordHash: `${parameters}$${toHex(await hashCode(hash, password, salt))}`,
    passwordSalt: toHex(salt)
  }
}

const STORED_HASH =
  /^(?:scrypt\$(?<cost>1[2-9]|20)|argon2id\$m=(?<memory>[1-9]\d{4,6}),t=3,p=1)\$(?<hash>[0-9a-f]{64})$/

const passwordRow = (userId: string) => ({
  userId: { eq: userId },
  provider: { eq: "password" },
  providerUserId: { eq: userId }
})

type HashedPassword = Awaited<ReturnType<typeof hashUserPassword>>

const passwordIdentity = (userId: string, password: HashedPassword) => ({
  userId,
  provider: "password",
  providerUserId: userId,
  label: null,
  scope: null,
  accessToken: null,
  accessTokenExpiresAt: null,
  refreshToken: null,
  refreshTokenExpiresAt: null,
  ...password
})

/** Inserts the user's password row. */
export function insertUserPassword(
  internals: AuthInternals,
  userId: string,
  password: HashedPassword
) {
  return insertRow(internals, "identities", passwordIdentity(userId, password))
}

/** Reads the user's password row with hash. */
export async function selectUserPassword(
  internals: AuthInternals,
  userId: string
) {
  // internals.db hides the password columns
  const [stored] = await internals.config.db.select({
    table: "identities",
    where: passwordRow(userId),
    limit: 1,
    orderBy: { id: "asc" }
  })

  return stored
}

/** Replaces the read password row, or inserts, within `writes`. */
export async function setUserPassword<const W extends readonly AuthWrite[]>(
  internals: AuthInternals,
  userId: string,
  password: HashedPassword,
  replaced: Awaited<ReturnType<typeof selectUserPassword>>,
  writes: (password: AuthWrite) => W
) {
  const write: AuthWrite = replaced
    ? {
        update: {
          table: "identities",
          where: {
            ...passwordRow(userId),
            // A hand-made row may lack one
            ...(replaced.passwordHash
              ? { passwordHash: { eq: replaced.passwordHash } }
              : { updatedAt: unchangedSince(replaced.updatedAt) })
          },
          values: { ...password, updatedAt: stampAfter(replaced.updatedAt) }
        }
      }
    : {
        insert: {
          table: "identities",
          values: await stampRow(
            internals,
            "identities",
            passwordIdentity(userId, password)
          )
        }
      }
  const list = writes(write)
  const results = await writeAll(internals, list).catch(
    async (error: unknown) => {
      if (replaced || !(await selectUserPassword(internals, userId))) {
        throw error
      }
      throw new AuthApiError("conflict")
    }
  )
  const written = results[list.indexOf(write)]
  if (Array.isArray(written) && written.length === 0) {
    throw new AuthApiError("conflict")
  }

  return results
}

/** Checks a password against the matching user's. */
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
  const user = await selectOne(internals, "users", where)
  if (!user) return null
  await checkRateLimit(internals, "passwords", `password:${user.id}`)

  const stored = await selectUserPassword(internals, user.id)
  if (!stored) return { userId: user.id, correct: false }

  const { hash } = internals.config
  const passwordHash = stored.passwordHash ?? ""
  const groups = STORED_HASH.exec(passwordHash)?.groups
  const memory = Number(groups?.memory)
  const parameters: HashParameters | undefined = groups?.cost
    ? { algorithm: "scrypt", cost: Number(groups.cost) }
    : memory >= 16384 && memory <= 1048576
      ? { algorithm: "argon2id", memory }
      : undefined
  if (
    !stored.passwordSalt ||
    !groups?.hash ||
    !parameters ||
    (parameters.algorithm === "argon2id" &&
      !hash.argon2id &&
      !hasBuiltinArgon2id())
  ) {
    internals.log.error("password hash unusable", {
      userId: user.id,
      algorithm: /^(scrypt|argon2id)\$/.exec(passwordHash)?.[1] ?? "unknown"
    })
    return { userId: user.id, correct: false }
  }
  const correct = constantTimeEqual(
    await hashCode(hash, password, hexToBytes(stored.passwordSalt), parameters),
    hexToBytes(groups.hash)
  )
  const weaker =
    parameters.algorithm === "scrypt"
      ? hash.algorithm !== "scrypt" || parameters.cost < hash.cost
      : hash.algorithm !== "argon2id" || parameters.memory < hash.memory
  let verified = passwordHash
  if (correct && weaker) {
    try {
      const rehashed = await hashUserPassword(internals, password)
      const [updated] = await internals.db.update({
        table: "identities",
        where: { id: { eq: stored.id }, passwordHash: { eq: passwordHash } },
        values: rehashed
      })
      if (updated) verified = rehashed.passwordHash
    } catch (error) {
      internals.log.error("password rehash failed", {
        userId: user.id,
        errorName: errorName(error)
      })
      internals.log.debug("password rehash failed", {
        userId: user.id,
        error: String(error)
      })
    }
  }

  return { userId: user.id, correct, passwordHash: verified }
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
