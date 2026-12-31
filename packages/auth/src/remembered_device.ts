import { createNewSessionCondition, type NewSession } from "./session"
import {
  createTimedToken,
  getServerCookie,
  getSessionId,
  getTimedCookieNames,
  readTimedCookie,
  rememberedDeviceTokenCookiePrefix
} from "./cookies"
import {
  type DeleteStep,
  type InsertStep,
  parent,
  type SilentWriteStep,
  type Where
} from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { createId, createIdResult, createIdValues } from "./ids"
import type { Server } from "./server"
import {
  encodeId,
  generateSessionSecret,
  hashSessionSecret,
  parseSessionToken,
  validateFlowSessionToken
} from "./session_token"
import { addSeconds } from "./time"

// Replaces the second step of signing in with a password. It never signs anyone in by itself.
export interface RememberedDevice {
  id: string
  userId: string
  secretHash: Uint8Array
}

// Signing in again never extends it.
export const rememberedDeviceDurationSeconds: number = 60 * 60 * 24 * 30

const maxRememberedDeviceCount = 5

interface NewRememberedDevice {
  // Null when the database makes it. Then it's the result of the last step.
  id: string | null
  secret: Uint8Array
  steps: (SilentWriteStep | InsertStep<"verification">)[]
}

// The steps run in the transaction that inserts the session.
export function createRememberedDevice(
  server: Server,
  session: NewSession,
  userId: string
): NewRememberedDevice {
  const id = createId(server, "verification")
  const secret = generateSessionSecret()
  const { createdAt } = session
  const sessionCondition = createNewSessionCondition(session)

  return {
    id,
    secret,
    steps: [
      ...getReplacedCookieNames(server, userId).flatMap((name) =>
        createReplacedDeviceDeletionSteps(getRememberedDeviceToken(server, name), sessionCondition)
      ),
      {
        insert: "verification",
        from: { table: "session", where: sessionCondition },
        values: {
          ...createIdValues(id),
          action: "remembered_device",
          targetId: session.id ?? parent("id"),
          userId,
          secretHash: hashSessionSecret(secret),
          createdAt,
          updatedAt: createdAt,
          expiresAt: addSeconds(createdAt, rememberedDeviceDurationSeconds)
        },
        ...createIdResult(id)
      }
    ]
  }
}

export function getRememberedDeviceCookieName(userId: string): string {
  return rememberedDeviceTokenCookiePrefix + encodeId(userId)
}

// Cookies from before they had a time are still accepted.
function getRememberedDeviceToken(server: Server, cookieName: string): string | null {
  return readTimedCookie(server, cookieName)?.token ?? getServerCookie(server, cookieName)
}

// The user's own cookie, and the oldest ones over the limit.
function getReplacedCookieNames(server: Server, userId: string): string[] {
  const cookieName = getRememberedDeviceCookieName(userId)

  const otherCookieNames = getTimedCookieNames(server, rememberedDeviceTokenCookiePrefix).filter(
    (name) => name !== cookieName
  )

  return [cookieName, ...otherCookieNames.slice(maxRememberedDeviceCount - 1)]
}

// The device can belong to another account, so the secret has to match.
function createReplacedDeviceDeletionSteps(
  rememberedDeviceToken: string | null,
  session: Where<"session", never>
): SilentWriteStep[] {
  if (rememberedDeviceToken === null) {
    return []
  }

  try {
    const { sessionId: rememberedDeviceId, sessionSecret } =
      parseSessionToken(rememberedDeviceToken)

    return [
      {
        delete: "verification",
        where: {
          id: rememberedDeviceId,
          action: "remembered_device",
          secretHash: hashSessionSecret(sessionSecret)
        },
        when: [{ exists: "session", where: session }]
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
      expiresAt: { gt: new Date() }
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
  return await validateFlowSessionToken(server, rememberedDeviceToken, {
    getSession: getRememberedDevice,
    invalidTokenError: InvalidRememberedDeviceTokenError,
    label: "remembered device"
  })
}

// Returns null if this browser isn't remembered for the user.
export async function validateRequestRememberedDeviceToken(
  server: Server,
  userId: string
): Promise<RememberedDevice | null> {
  if (!server.allowRememberDevice) {
    return null
  }

  const cookieName = getRememberedDeviceCookieName(userId)
  const rememberedDeviceToken = getRememberedDeviceToken(server, cookieName)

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

  server.sessionCookies.set(cookieName, "")
  return null
}

// Not validated, so it only picks between the devices of a user who is signed in.
export function getRequestRememberedDeviceId(server: Server, userId: string): string {
  return getSessionId(getRememberedDeviceToken(server, getRememberedDeviceCookieName(userId))) ?? ""
}

export function setRememberedDeviceTokenCookie(
  server: Server,
  userId: string,
  rememberedDeviceToken: string,
  createdAt: Date
): void {
  for (const name of getReplacedCookieNames(server, userId)) {
    server.sessionCookies.set(name, "")
  }

  server.sessionCookies.set(
    getRememberedDeviceCookieName(userId),
    createTimedToken(rememberedDeviceToken, createdAt)
  )
}

// The one in this browser, and the ones that belong to the sessions.
export function createRememberedDeviceDeletionStep(
  server: Server,
  userId: string,
  sessionIds: string[]
): DeleteStep<"verification"> & { result?: never } {
  return {
    delete: "verification",
    where: {
      userId,
      action: "remembered_device",
      or: [{ id: getRequestRememberedDeviceId(server, userId) }, { targetId: { in: sessionIds } }]
    }
  }
}
