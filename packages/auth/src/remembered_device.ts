import type { AuthSession } from "./auth_session"
import { getCookiePrefix, getServerCookie, rememberedDeviceTokenCookiePrefix } from "./cookies"
import { constantTimeCompare } from "./crypto"
import type { WriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server } from "./server"
import {
  createSessionToken,
  generateSessionSecret,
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

// The steps run in the transaction that inserts the auth session.
export function createRememberedDevice(
  server: Server,
  { id: authSessionId, userId, createdAt }: AuthSession
): { rememberedDeviceToken: string; steps: WriteStep[] } {
  const rememberedDeviceId = generateItemId()
  const rememberedDeviceSecret = generateSessionSecret()

  return {
    rememberedDeviceToken: createSessionToken(rememberedDeviceId, rememberedDeviceSecret),
    steps: [
      ...getReplacedCookieNames(server, userId).flatMap((name) =>
        createReplacedDeviceDeletionSteps(getServerCookie(server, name), authSessionId)
      ),
      {
        insert: "verification",
        from: { table: "session", where: { id: authSessionId } },
        values: {
          id: rememberedDeviceId,
          action: "remembered_device",
          targetId: authSessionId,
          userId,
          secretHash: hashSessionSecret(rememberedDeviceSecret),
          createdAt: toUnixSeconds(createdAt),
          expiresAt: toUnixSeconds(createdAt) + rememberedDeviceDurationSeconds
        }
      }
    ]
  }
}

// The user's own cookie, and the ones over the limit. Browsers usually send the oldest first.
function getReplacedCookieNames(server: Server, userId: string): string[] {
  const cookieName = rememberedDeviceTokenCookiePrefix + userId
  const prefix = getCookiePrefix(server)

  const otherCookieNames = getCookieNames(server.request).flatMap((rawName) => {
    if (!rawName.startsWith(prefix)) {
      return []
    }

    const name = rawName.slice(prefix.length)

    return name.startsWith(rememberedDeviceTokenCookiePrefix) && name !== cookieName ? [name] : []
  })

  return [cookieName, ...otherCookieNames.slice(0, 1 - maxRememberedDeviceCount)]
}

// The device can belong to another account, so the secret has to match.
function createReplacedDeviceDeletionSteps(
  rememberedDeviceToken: string | null,
  authSessionId: string
): WriteStep[] {
  if (rememberedDeviceToken === null) {
    return []
  }

  try {
    const { sessionId, sessionSecret } = parseSessionToken(rememberedDeviceToken)

    return [
      {
        delete: "verification",
        where: {
          id: sessionId,
          action: "remembered_device",
          secretHash: hashSessionSecret(sessionSecret)
        },
        when: [{ exists: "session", where: { id: authSessionId } }]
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
  const record = await server.database.findOne("verification", {
    where: {
      id: rememberedDeviceId,
      action: "remembered_device",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["userId", "secretHash"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return { id: rememberedDeviceId, userId: record.userId!, secretHash: record.secretHash! }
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
  const rememberedDeviceToken = getServerCookie(server, cookieName)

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
  const rememberedDeviceToken = getServerCookie(server, rememberedDeviceTokenCookiePrefix + userId)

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
export function createRememberedDeviceDeletionStep(
  server: Server,
  userId: string,
  authSessionIds: string[]
): WriteStep {
  return {
    delete: "verification",
    where: {
      userId,
      action: "remembered_device",
      or: [
        { id: getRequestRememberedDeviceId(server, userId) },
        { targetId: { in: authSessionIds } }
      ]
    }
  }
}
