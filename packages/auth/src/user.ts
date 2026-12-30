import { constantTimeCompare, sha1 } from "./crypto"
import { encodeHexLowerCase } from "@oslojs/encoding"
import {
  type AccountRequirements,
  createRequirementIncludes,
  readRequirements
} from "./account_requirements"
import { DatabaseConstraintError, parent, type Where } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError, UsernameAlreadySetError } from "./errors"
import { argon2idKey } from "./hashing"
import type { Server, SharedServer } from "./server"

export interface PasswordValidationInfo {
  password: string
  emailAddress: string | null
  phoneNumber: string | null
  username: string | null
  request: Request
}

export type ValidatePassword = (info: PasswordValidationInfo) => boolean | Promise<boolean>

export interface User extends AccountRequirements {
  id: string
  // Null until the user has a verified email address.
  emailAddress: string | null
  // Null until the user has a verified phone number.
  phoneNumber: string | null
  // Always lowercase. Null until the user chooses one.
  username: string | null
  // The username the way the user typed it.
  displayUsername: string | null
  name: string | null
  picture: string | null
  passwordHash: Uint8Array | null
  passwordSalt: Uint8Array | null
  // Only a passkey can sign in or verify identity.
  passkeyOnly: boolean
  // A password sign-in needs a second step.
  twoFactorEnabled: boolean
  createdAt: Date
  // When something here last changed, not when the user last signed in. A change can have to wait for
  // another one that started later, and then the later time stays.
  updatedAt: Date
}

export async function hashUserPassword(
  server: Server,
  password: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  await server.cpuIntensiveSemaphore.acquire()

  try {
    return await argon2idKey(password, salt)
  } finally {
    server.cpuIntensiveSemaphore.release()
  }
}

export async function verifyUserPassword(
  server: Server,
  user: User,
  password: string
): Promise<boolean> {
  return (
    user.passwordHash !== null &&
    user.passwordSalt !== null &&
    constantTimeCompare(
      user.passwordHash,
      await hashUserPassword(server, password, user.passwordSalt)
    )
  )
}

export async function verifyUserPasswordStrength(password: string): Promise<boolean> {
  const passwordHash = encodeHexLowerCase(sha1(new TextEncoder().encode(password)))
  const hashPrefix = passwordHash.slice(0, 5)
  const url = `https://api.pwnedpasswords.com/range/${hashPrefix}`
  let response: Response

  try {
    response = await fetch(url, {
      headers: { "Add-Padding": "true" },
      // By default, Cloudflare Workers refuse "error". The status check below refuses redirects.
      redirect: "manual",
      signal: AbortSignal.timeout(10_000)
    })
  } catch (error) {
    throw new Error(`failed to send request to ${url}: ${String(error)}`)
  }

  if (response.status !== 200) {
    await response.body?.cancel()
    throw new Error(`received status code ${response.status} from ${url}`)
  }

  const text = await response.text()

  for (const line of text.split("\n")) {
    const [rawHashSuffix = "", rawCount = "0"] = line.trim().split(":")
    const hashSuffix = rawHashSuffix.trim().toLowerCase()
    const count = Number(rawCount.trim())

    if (count > 0 && passwordHash === hashPrefix + hashSuffix) {
      return false
    }
  }

  return true
}

export function verifyUserPasswordPattern(password: string): boolean {
  if (password.length < 10 || password.length > 100) {
    return false
  }

  for (const char of password) {
    const codePoint = char.codePointAt(0)!

    if (
      codePoint < 0x20 ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return false
    }
  }

  if (password[0] === " " || password[password.length - 1] === " ") {
    return false
  }

  return true
}

export async function checkUserEmailAddressAvailability(
  server: Server,
  emailAddress: string
): Promise<boolean> {
  return (await server.database.count("user", { where: { emailAddress } })) < 1
}

export async function checkUserPhoneNumberAvailability(
  server: Server,
  phoneNumber: string
): Promise<boolean> {
  return (await server.database.count("user", { where: { phoneNumber } })) < 1
}

async function findUser(server: SharedServer, where: Where<"user">): Promise<User> {
  const user = await server.database.findOne("user", {
    where,
    // Fields only exist for the options that are on.
    select: [
      "id",
      "name",
      "picture",
      "createdAt",
      "updatedAt",
      ...(server.emailAddressColumn ? (["emailAddress"] as const) : []),
      ...(server.phoneNumber ? (["phoneNumber"] as const) : []),
      ...(server.usernameColumns ? (["username", "displayUsername"] as const) : []),
      ...(server.authMethods.password ? (["passwordHash", "passwordSalt"] as const) : []),
      ...(server.passkeyOnlyTables ? (["passkeyOnly"] as const) : []),
      ...(server.twoFactor ? (["twoFactorEnabled"] as const) : [])
    ],
    include: createRequirementIncludes(server, parent("id"))
  })

  if (user === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: user.id,
    emailAddress: user.emailAddress ?? null,
    phoneNumber: user.phoneNumber ?? null,
    username: user.username ?? null,
    displayUsername: user.displayUsername ?? null,
    name: user.name,
    picture: user.picture,
    passwordHash: user.passwordHash ?? null,
    passwordSalt: user.passwordSalt ?? null,
    ...readRequirements(user, user),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  }
}

export async function getUser(server: SharedServer, userId: string): Promise<User> {
  return await findUser(server, { id: userId })
}

export async function getUserByEmailAddress(
  server: Server,
  emailAddress: string
): Promise<User & { emailAddress: string }> {
  return { ...(await findUser(server, { emailAddress })), emailAddress }
}

export async function getUserByPhoneNumber(
  server: Server,
  phoneNumber: string
): Promise<User & { phoneNumber: string }> {
  return { ...(await findUser(server, { phoneNumber })), phoneNumber }
}

export async function getUserByUsername(server: Server, username: string): Promise<User> {
  return await findUser(server, { username: username.toLowerCase() })
}

export function verifyUsernamePattern(username: string): boolean {
  return /^[a-zA-Z0-9_-]{3,31}$/.test(username)
}

export async function checkUserUsernameAvailability(
  server: Server,
  username: string
): Promise<boolean> {
  return (await server.database.count("user", { where: { username: username.toLowerCase() } })) < 1
}

// Only a first username or new capitalization. Another username needs an identity check.
export async function setUserUsername(
  server: Server,
  userId: string,
  displayUsername: string
): Promise<void> {
  const username = displayUsername.toLowerCase()

  let user

  try {
    ;[, user] = await server.database.transaction([
      {
        update: "user",
        where: {
          id: userId,
          // Saving the same username again isn't a change.
          or: [
            { username: null },
            { username, displayUsername: null },
            { username, displayUsername: { not: displayUsername } }
          ]
        },
        set: { username, displayUsername, updatedAt: { max: new Date() } }
      },
      { findOne: "user", where: { id: userId }, select: ["username"] }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update user table: ${String(error)}`)
  }

  if (user === null) {
    throw new ItemNotFoundError()
  }

  if (user.username !== username) {
    throw new UsernameAlreadySetError()
  }
}
