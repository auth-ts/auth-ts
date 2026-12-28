import { sha256 } from "./crypto"
import {
  type Check,
  type InsertStep,
  parent,
  type SilentWriteStep,
  type Where
} from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { createId, createIdValues } from "./ids"
import { getWebauthnUserHandle } from "./passkey"
import { encodeBase32 } from "./random"
import type { Server, SharedServer } from "./server"
import { toUnixSeconds } from "./time"

const recoveryCodeCount = 10
const recoveryCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

function generateRecoveryCode(): string {
  const bytes = new Uint8Array(15)
  crypto.getRandomValues(bytes)
  return encodeBase32(bytes, recoveryCodeAlphabet)
}

// The codes have 120 random bits, so a fast hash is enough.
export function hashRecoveryCode(recoveryCode: string): Uint8Array {
  return sha256(new TextEncoder().encode(recoveryCode))
}

export function verifyRecoveryCodePattern(recoveryCode: string): boolean {
  return /^[A-HJ-NP-Z2-9]{24}$/.test(recoveryCode)
}

// Replaces every code of the user when the checks pass. The codes can't be read again later.
export function createRecoveryCodes(
  server: SharedServer,
  userId: string,
  when: Check[],
  now: Date
): { recoveryCodes: string[]; steps: SilentWriteStep[] } {
  const recoveryCodes = Array.from({ length: recoveryCodeCount }, generateRecoveryCode)

  return {
    recoveryCodes,
    steps: [
      { delete: "recoveryCode", where: { userId }, when },
      ...recoveryCodes.map((recoveryCode) =>
        createRecoveryCodeInsertStep(
          createId(server, "recoveryCode"),
          userId,
          recoveryCode,
          when,
          now
        )
      )
    ]
  }
}

// Only saves them if the user has none. Then the first step inserts one, and the codes have to be
// shown. That can't be known before, since another request can save some until the last moment.
export function createFirstRecoveryCodes(
  server: SharedServer,
  userId: string,
  when: Check[],
  now: Date
): {
  recoveryCodes: string[]
  steps: [InsertStep<"recoveryCode"> & { result: "count" }, ...SilentWriteStep[]]
} {
  const recoveryCodes = Array.from({ length: recoveryCodeCount }, generateRecoveryCode)
  const [firstCode, ...otherCodes] = recoveryCodes as [string, ...string[]]
  const firstId = createId(server, "recoveryCode")

  // No other user has the same code.
  const first: Where<"recoveryCode"> =
    firstId === null ? { codeHash: hashRecoveryCode(firstCode) } : { id: firstId }

  return {
    recoveryCodes,
    steps: [
      {
        ...createRecoveryCodeInsertStep(
          firstId,
          userId,
          firstCode,
          [{ missing: "recoveryCode", where: { userId } }, ...when],
          now
        ),
        result: "count"
      },
      ...otherCodes.map((recoveryCode) =>
        createRecoveryCodeInsertStep(
          createId(server, "recoveryCode"),
          userId,
          recoveryCode,
          [{ exists: "recoveryCode", where: first }],
          now
        )
      )
    ]
  }
}

function createRecoveryCodeInsertStep(
  id: string | null,
  userId: string,
  recoveryCode: string,
  when: Check[],
  now: Date
): InsertStep<"recoveryCode"> & { result?: never } {
  return {
    insert: "recoveryCode",
    from: { table: "user", where: { id: userId } },
    values: {
      ...createIdValues(id),
      userId,
      codeHash: hashRecoveryCode(recoveryCode),
      createdAt: toUnixSeconds(now)
    },
    when
  }
}

export function createRecoveryCodeDeletionStep(
  userId: string,
  recoveryCode: string
): SilentWriteStep {
  return { delete: "recoveryCode", where: { userId, codeHash: hashRecoveryCode(recoveryCode) } }
}

export interface RecoveryCodeUser {
  userId: string
  webauthnUserHandle: string
}

export async function getRecoveryCodeUser(
  server: Server,
  recoveryCode: string
): Promise<RecoveryCodeUser> {
  const record = await server.database.findOne("recoveryCode", {
    where: { codeHash: hashRecoveryCode(recoveryCode) },
    select: ["userId"],
    ...(server.webauthnUserHandles && {
      include: {
        passkey: {
          table: "passkey",
          where: { userId: parent("userId") },
          select: ["webauthnUserHandle"]
        }
      }
    })
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return {
    userId: record.userId,
    webauthnUserHandle: getWebauthnUserHandle(server, record.userId, record.passkey)
  }
}

export async function getUserRecoveryCodeCount(
  server: SharedServer,
  userId: string
): Promise<number> {
  return server.recoveryCodeTables
    ? await server.database.count("recoveryCode", { where: { userId } })
    : 0
}
