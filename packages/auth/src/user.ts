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

export async function getUser(server: SharedServer, userId: string): Promise<User> {
  const row = await server.database.queryOne(
    server.authMethods.password
      ? "SELECT email_address, created_at, name, image, password_hash, password_salt FROM user WHERE id = ?"
      : "SELECT email_address, created_at, name, image FROM user WHERE id = ?",
    [userId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: userId,
    emailAddress: row.stringNullable(0),
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: server.authMethods.password ? row.bytesNullable(4) : null,
    passwordSalt: server.authMethods.password ? row.bytesNullable(5) : null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}

export async function getUserByEmailAddress(
  server: Server,
  emailAddress: string
): Promise<User & { emailAddress: string }> {
  const row = await server.database.queryOne(
    server.authMethods.password
      ? "SELECT id, created_at, name, image, password_hash, password_salt FROM user WHERE email_address = ?"
      : "SELECT id, created_at, name, image FROM user WHERE email_address = ?",
    [emailAddress]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: row.string(0),
    emailAddress,
    name: row.stringNullable(2),
    image: row.stringNullable(3),
    passwordHash: server.authMethods.password ? row.bytesNullable(4) : null,
    passwordSalt: server.authMethods.password ? row.bytesNullable(5) : null,
    createdAt: fromUnixSeconds(row.number(1))
  }
}
