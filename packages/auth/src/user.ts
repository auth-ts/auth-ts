import type { Rows } from "@pilcrowjs/db-query"
import { sha1 } from "./crypto"
import { encodeHexLowerCase } from "@oslojs/encoding"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, UsernameAlreadySetError } from "./errors"
import { argon2idKey } from "./hashing"
import { fromUnixSeconds } from "./time"
import type { Server, SharedServer } from "./server"
import type { TwoFactorMethod } from "./two_factor_options"

export interface User {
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
  image: string | null
  passwordHash: Uint8Array | null
  passwordSalt: Uint8Array | null
  // Only a passkey can sign in or verify identity.
  passkeyOnly: boolean
  // What the user needs after their password. Null while two-step verification is off.
  twoFactorMethod: TwoFactorMethod | null
  createdAt: Date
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

export async function verifyUserPasswordStrength(password: string): Promise<boolean> {
  const passwordHash = encodeHexLowerCase(sha1(new TextEncoder().encode(password)))
  const hashPrefix = passwordHash.slice(0, 5)
  const url = `https://api.pwnedpasswords.com/range/${hashPrefix}`
  let response: Response

  try {
    response = await fetch(url)
  } catch (error) {
    throw new Error(`failed to send post request to ${url}: ${String(error)}`)
  }

  if (response.status !== 200) {
    await response.body?.cancel()
    throw new Error(`received status code ${response.status} from ${url}`)
  }

  const text = await response.text()

  for (const line of text.split("\n")) {
    const hashSuffix = line.slice(0, 35).toLowerCase()

    if (passwordHash === hashPrefix + hashSuffix) {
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
    if (char < " " || char > "~") {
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
  const row = await server.database.queryOne("SELECT id FROM user WHERE email_address = ?", [
    emailAddress
  ])

  return row === null
}

export async function checkUserPhoneNumberAvailability(
  server: Server,
  phoneNumber: string
): Promise<boolean> {
  const row = await server.database.queryOne("SELECT id FROM user WHERE phone_number = ?", [
    phoneNumber
  ])

  return row === null
}

// Columns only exist for the options that are on.
function getOptionalUserColumns(server: SharedServer): string {
  return [
    server.phoneNumber ? "phone_number" : "NULL AS phone_number",
    server.authMethods.password
      ? "password_hash, password_salt"
      : "NULL AS password_hash, NULL AS password_salt",
    server.username ? "username, display_username" : "NULL AS username, NULL AS display_username",
    server.passkeyOnlyTables ? "passkey_only" : "0 AS passkey_only",
    server.twoFactor ? "two_factor_method" : "NULL AS two_factor_method"
  ].join(", ")
}

export async function getUser(server: SharedServer, userId: string): Promise<User> {
  const row = await server.database.queryOne(
    `SELECT email_address, created_at, name, image, ${getOptionalUserColumns(server)} FROM user WHERE id = ?`,
    [userId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: userId,
    emailAddress: row.stringNullable(0),
    phoneNumber: row.stringNullable(4),
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: row.bytesNullable(5),
    passwordSalt: row.bytesNullable(6),
    username: row.stringNullable(7),
    displayUsername: row.stringNullable(8),
    passkeyOnly: Boolean(row.number(9)),
    twoFactorMethod: row.stringNullable(10) as TwoFactorMethod | null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}

export async function getUserByEmailAddress(
  server: Server,
  emailAddress: string
): Promise<User & { emailAddress: string }> {
  const row = await server.database.queryOne(
    `SELECT id, created_at, name, image, ${getOptionalUserColumns(server)} FROM user WHERE email_address = ?`,
    [emailAddress]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: row.string(0),
    emailAddress,
    phoneNumber: row.stringNullable(4),
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: row.bytesNullable(5),
    passwordSalt: row.bytesNullable(6),
    username: row.stringNullable(7),
    displayUsername: row.stringNullable(8),
    passkeyOnly: Boolean(row.number(9)),
    twoFactorMethod: row.stringNullable(10) as TwoFactorMethod | null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}

export async function getUserByPhoneNumber(
  server: Server,
  phoneNumber: string
): Promise<User & { phoneNumber: string }> {
  const row = await server.database.queryOne(
    `SELECT id, created_at, name, image, email_address, ${getOptionalUserColumns(server)} FROM user WHERE phone_number = ?`,
    [phoneNumber]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: row.string(0),
    emailAddress: row.stringNullable(4),
    phoneNumber,
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: row.bytesNullable(6),
    passwordSalt: row.bytesNullable(7),
    username: row.stringNullable(8),
    displayUsername: row.stringNullable(9),
    passkeyOnly: Boolean(row.number(10)),
    twoFactorMethod: row.stringNullable(11) as TwoFactorMethod | null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}

export async function getUserByUsername(server: Server, username: string): Promise<User> {
  const row = await server.database.queryOne(
    `SELECT id, created_at, name, image, email_address, ${getOptionalUserColumns(server)} FROM user WHERE username = ?`,
    [username.toLowerCase()]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: row.string(0),
    emailAddress: row.stringNullable(4),
    phoneNumber: row.stringNullable(5),
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: row.bytesNullable(6),
    passwordSalt: row.bytesNullable(7),
    username: row.stringNullable(8),
    displayUsername: row.stringNullable(9),
    passkeyOnly: Boolean(row.number(10)),
    twoFactorMethod: row.stringNullable(11) as TwoFactorMethod | null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}

export function verifyUsernamePattern(username: string): boolean {
  return /^[a-zA-Z0-9_-]{3,31}$/.test(username)
}

export async function checkUserUsernameAvailability(
  server: Server,
  username: string
): Promise<boolean> {
  const row = await server.database.queryOne("SELECT id FROM user WHERE username = ?", [
    username.toLowerCase()
  ])

  return row === null
}

// Only a first username or new capitalization. Another username needs an identity check.
export async function setUserUsername(
  server: Server,
  userId: string,
  username: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement:
          "UPDATE user SET username = ?, display_username = ? WHERE id = ? AND (username IS NULL OR username = ?) RETURNING id",
        params: [username.toLowerCase(), username, userId, username.toLowerCase()]
      },
      { statement: "SELECT id FROM user WHERE id = ?", params: [userId] }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update user table: ${String(error)}`)
  }

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new UsernameAlreadySetError()
  }
}
