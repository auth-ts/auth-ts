import { sha256 } from "./crypto"
import type { DatabaseStatement } from "./database"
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

// Replaces every code of the user when the condition holds. The codes can't be read again later.
export function createRecoveryCodes(
  userId: string,
  condition: string,
  conditionParams: unknown[],
  now: Date
): { recoveryCodes: string[]; statements: DatabaseStatement[] } {
  const recoveryCodes = Array.from({ length: recoveryCodeCount }, generateRecoveryCode)

  return {
    recoveryCodes,
    statements: [
      {
        statement: `DELETE FROM recovery_code WHERE user_id = ? AND ${condition}`,
        params: [userId, ...conditionParams]
      },
      ...recoveryCodes.map((recoveryCode) => ({
        statement: `INSERT INTO recovery_code (id, user_id, code_hash, created_at)
SELECT ?, id, ?, ? FROM user WHERE id = ? AND ${condition}`,
        params: [
          generateItemId(),
          hashRecoveryCode(recoveryCode),
          toUnixSeconds(now),
          userId,
          ...conditionParams
        ]
      }))
    ]
  }
}

export function createRecoveryCodeDeletionStatement(
  userId: string,
  recoveryCode: string
): DatabaseStatement {
  return {
    statement: "DELETE FROM recovery_code WHERE user_id = ? AND code_hash = ? RETURNING id",
    params: [userId, hashRecoveryCode(recoveryCode)]
  }
}

export async function getRecoveryCodeUserId(server: Server, recoveryCode: string): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT user_id FROM recovery_code WHERE code_hash = ?",
    [hashRecoveryCode(recoveryCode)]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return row.string(0)
}

export async function getUserRecoveryCodeCount(
  server: SharedServer,
  userId: string
): Promise<number> {
  const row = await server.database.queryOneOrThrow(
    "SELECT count(*) FROM recovery_code WHERE user_id = ?",
    [userId]
  )

  return row.number(0)
}
