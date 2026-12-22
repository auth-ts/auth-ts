import type { AuthSession } from "./auth_session"
import { rememberedDeviceTokenCookiePrefix } from "./cookies"
import { constantTimeCompare } from "./crypto"
import type { DatabaseStatement } from "./database"
import { ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server } from "./server"
import {
  createSessionToken,
  generateSessionSecret,
  getCookie,
  getCookieNames,
  hashSessionSecret,
  parseSessionToken
} from "./session"
import { toUnixSeconds } from "./time"

// Replaces the second step of signing in with a password. It never signs anyone in by itself.
export interface RememberedDevice {
  id: string
  userId: string
  secretHash: Uint8Array
}

// Signing in again never extends it.
export const rememberedDeviceDurationSeconds: number = 60 * 60 * 24 * 30

const maxRememberedDeviceCount = 5

// The statements run in the transaction that inserts the auth session.
export function createRememberedDevice(
  server: Server,
  { id: authSessionId, userId, createdAt }: AuthSession
): { rememberedDeviceToken: string; statements: DatabaseStatement[] } {
  const rememberedDeviceId = generateItemId()
  const rememberedDeviceSecret = generateSessionSecret()

  return {
    rememberedDeviceToken: createSessionToken(rememberedDeviceId, rememberedDeviceSecret),
    statements: [
      ...getReplacedCookieNames(server, userId).flatMap((name) =>
        createReplacedDeviceDeletionStatements(getCookie(server.request, name), authSessionId)
      ),
      {
        statement: `INSERT INTO verification (id, action, target_id, user_id, secret_hash, created_at, expires_at)
SELECT ?, 'remembered_device', session.id, session.user_id, ?, ?, ? FROM session WHERE session.id = ?`,
        params: [
          rememberedDeviceId,
          hashSessionSecret(rememberedDeviceSecret),
          toUnixSeconds(createdAt),
          toUnixSeconds(createdAt) + rememberedDeviceDurationSeconds,
          authSessionId
        ]
      }
    ]
  }
}

// The user's own cookie, and the ones over the limit. Browsers usually send the oldest first.
function getReplacedCookieNames(server: Server, userId: string): string[] {
  const cookieName = rememberedDeviceTokenCookiePrefix + userId

  const otherCookieNames = getCookieNames(server.request).filter(
    (name) => name.startsWith(rememberedDeviceTokenCookiePrefix) && name !== cookieName
  )

  return [cookieName, ...otherCookieNames.slice(0, 1 - maxRememberedDeviceCount)]
}

// The device can belong to another account, so the secret has to match.
function createReplacedDeviceDeletionStatements(
  rememberedDeviceToken: string | null,
  authSessionId: string
): DatabaseStatement[] {
  if (rememberedDeviceToken === null) {
    return []
  }

  try {
    const { sessionId, sessionSecret } = parseSessionToken(rememberedDeviceToken)

    return [
      {
        statement:
          "DELETE FROM verification WHERE id = ? AND secret_hash = ? AND action = 'remembered_device' AND EXISTS (SELECT 1 FROM session WHERE id = ?)",
        params: [sessionId, hashSessionSecret(sessionSecret), authSessionId]
      }
    ]
  } catch {
    return []
  }
}

export async function getRememberedDevice(
  server: Server,
  rememberedDeviceId: string
): Promise<RememberedDevice> {
  const row = await server.database.queryOne(
    "SELECT user_id, secret_hash FROM verification WHERE id = ? AND action = 'remembered_device' AND expires_at > ?",
    [rememberedDeviceId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return { id: rememberedDeviceId, userId: row.string(0), secretHash: row.bytes(1) }
}

export class InvalidRememberedDeviceTokenError extends Error {
  constructor() {
    super("invalid remembered device token")
  }
}

export async function validateRememberedDeviceToken(
  server: Server,
  rememberedDeviceToken: string
): Promise<RememberedDevice> {
  let rememberedDeviceId: string
  let rememberedDeviceSecret: Uint8Array

  try {
    ;({ sessionId: rememberedDeviceId, sessionSecret: rememberedDeviceSecret } =
      parseSessionToken(rememberedDeviceToken))
  } catch {
    throw new InvalidRememberedDeviceTokenError()
  }

  let rememberedDevice: RememberedDevice

  try {
    rememberedDevice = await getRememberedDevice(server, rememberedDeviceId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidRememberedDeviceTokenError()
    }

    throw new Error(`failed to get remembered device: ${String(error)}`)
  }

  if (
    !constantTimeCompare(hashSessionSecret(rememberedDeviceSecret), rememberedDevice.secretHash)
  ) {
    throw new InvalidRememberedDeviceTokenError()
  }

  return rememberedDevice
}

// Returns null if this browser isn't remembered for the user.
export async function validateRequestRememberedDeviceToken(
  server: Server,
  userId: string
): Promise<RememberedDevice | null> {
  if (!server.allowRememberDevice) {
    return null
  }

  const cookieName = rememberedDeviceTokenCookiePrefix + userId
  const rememberedDeviceToken = getCookie(server.request, cookieName)

  if (rememberedDeviceToken === null) {
    return null
  }

  try {
    const rememberedDevice = await validateRememberedDeviceToken(server, rememberedDeviceToken)

    if (rememberedDevice.userId === userId) {
      return rememberedDevice
    }
  } catch (error) {
    if (!(error instanceof InvalidRememberedDeviceTokenError)) {
      throw error
    }
  }

  server.authSessionCookies.set(cookieName, "")
  return null
}

// Not validated, so it only picks between the devices of a user who is signed in.
export function getRequestRememberedDeviceId(server: Server, userId: string): string {
  const rememberedDeviceToken = getCookie(
    server.request,
    rememberedDeviceTokenCookiePrefix + userId
  )

  return rememberedDeviceToken?.split(".")[0] ?? ""
}

export function setRememberedDeviceTokenCookie(
  server: Server,
  userId: string,
  rememberedDeviceToken: string
): void {
  for (const name of getReplacedCookieNames(server, userId)) {
    server.authSessionCookies.set(name, "")
  }

  server.authSessionCookies.set(rememberedDeviceTokenCookiePrefix + userId, rememberedDeviceToken)
}

// The one in this browser, and the ones that belong to the auth sessions.
export function createRememberedDeviceDeletionStatement(
  server: Server,
  userId: string,
  authSessionIds: string[]
): DatabaseStatement {
  return {
    statement: `DELETE FROM verification WHERE user_id = ? AND action = 'remembered_device' AND (id = ? OR target_id IN (${authSessionIds.map(() => "?").join(", ")}))`,
    params: [userId, getRequestRememberedDeviceId(server, userId), ...authSessionIds]
  }
}
