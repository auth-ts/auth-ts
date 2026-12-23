import type { Rows } from "@pilcrowjs/db-query"
import { ItemNotFoundError, PhoneNumberNotSetError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { revokeIdentityVerificationSessionCode } from "./identity_verification"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import type { Server, SharedServer } from "./server"
import { createCodeInsertStatement, createVerificationUserLockStatement } from "./verification"

const identityVerificationSessionUserPhoneNumberQuery = `SELECT user.phone_number FROM verification
INNER JOIN user ON verification.user_id = user.id
WHERE verification.id = ? AND verification.action = 'identity_verification'`

export async function getIdentityVerificationSessionUserPhoneNumber(
  server: SharedServer,
  identityVerificationSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(identityVerificationSessionUserPhoneNumberQuery, [
    identityVerificationSessionId
  ])

  const phoneNumber = row?.stringNullable(0) ?? null

  if (phoneNumber === null) {
    throw new ItemNotFoundError()
  }

  return phoneNumber
}

export async function issueIdentityVerificationSessionPhoneCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<{ phoneCode: string; userPhoneNumber: string }> {
  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      createVerificationUserLockStatement(identityVerificationSessionId),
      {
        statement: identityVerificationSessionUserPhoneNumberQuery,
        params: [identityVerificationSessionId]
      },
      createCodeInsertStatement(
        identityVerificationSessionId,
        "identity_verification",
        "phone_code",
        phoneCodeHash,
        phoneCodeSalt,
        "AND EXISTS (SELECT 1 FROM user WHERE user.id = verification.user_id AND user.phone_number IS NOT NULL)"
      )
    ])
  } catch (error) {
    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  const [row] = results[1] ?? []

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  const phoneNumber = row.stringNullable(0)

  if (phoneNumber === null) {
    throw new PhoneNumberNotSetError()
  }

  return { phoneCode, userPhoneNumber: phoneNumber }
}

export async function revokeIdentityVerificationSessionPhoneCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  await revokeIdentityVerificationSessionCode(server, identityVerificationSessionId, "phone_code")
}
