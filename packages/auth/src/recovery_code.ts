import { sha256 } from "./crypto"
import type { Check, InsertStep, WriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { encodeBase32, generateItemId } from "./random"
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
  userId: string,
  when: Check[],
  now: Date
): { recoveryCodes: string[]; steps: WriteStep[] } {
  const recoveryCodes = Array.from({ length: recoveryCodeCount }, generateRecoveryCode)

  return {
    recoveryCodes,
    steps: [
      { delete: "recoveryCode", where: { userId }, when },
      ...recoveryCodes.map((recoveryCode) =>
        createRecoveryCodeInsertStep(generateItemId(), userId, recoveryCode, when, now)
      )
    ]
  }
}

// Only saves them if the user has none. Then the first step inserts one, and the codes have to be
// shown. That can't be known before, since another request can save some until the last moment.
export function createFirstRecoveryCodes(
  userId: string,
  when: Check[],
  now: Date
): { recoveryCodes: string[]; steps: WriteStep[] } {
  const recoveryCodes = Array.from({ length: recoveryCodeCount }, generateRecoveryCode)
  const firstId = generateItemId()

  return {
    recoveryCodes,
    steps: recoveryCodes.map((recoveryCode, index) =>
      index === 0
        ? {
            ...createRecoveryCodeInsertStep(
              firstId,
              userId,
              recoveryCode,
              [{ missing: "recoveryCode", where: { userId } }, ...when],
              now
            ),
            result: "count"
          }
        : createRecoveryCodeInsertStep(
            generateItemId(),
            userId,
            recoveryCode,
            [{ exists: "recoveryCode", where: { id: firstId } }],
            now
          )
    )
  }
}

function createRecoveryCodeInsertStep(
  id: string,
  userId: string,
  recoveryCode: string,
  when: Check[],
  now: Date
): InsertStep<"recoveryCode"> {
  return {
    insert: "recoveryCode",
    from: { table: "user", where: { id: userId } },
    values: { id, userId, codeHash: hashRecoveryCode(recoveryCode), createdAt: toUnixSeconds(now) },
    when
  }
}

export function createRecoveryCodeDeletionStep(userId: string, recoveryCode: string): WriteStep {
  return { delete: "recoveryCode", where: { userId, codeHash: hashRecoveryCode(recoveryCode) } }
}

export async function getRecoveryCodeUserId(server: Server, recoveryCode: string): Promise<string> {
  const record = await server.database.findOne("recoveryCode", {
    where: { codeHash: hashRecoveryCode(recoveryCode) },
    select: ["userId"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return record.userId
}

export async function getUserRecoveryCodeCount(
  server: SharedServer,
  userId: string
): Promise<number> {
  return server.recoveryCodeTables
    ? await server.database.count("recoveryCode", { where: { userId } })
    : 0
}
