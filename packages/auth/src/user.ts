import { sha1 } from "./crypto"
import { encodeHexLowerCase } from "@oslojs/encoding"
import { ItemNotFoundError } from "./errors"
import { argon2idKey } from "./hashing"
import { fromUnixSeconds } from "./time"
import type { Server, SharedServer } from "./server"

export interface User {
  id: string
  // Null until the user has a verified email address.
  emailAddress: string | null
  // Null until the user has a verified phone number.
  phoneNumber: string | null
  name: string | null
  image: string | null
  passwordHash: Uint8Array | null
  passwordSalt: Uint8Array | null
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
      : "NULL AS password_hash, NULL AS password_salt"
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
    createdAt: fromUnixSeconds(row.number(1))
  }
}
