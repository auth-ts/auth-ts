import type { Rows } from "@pilcrowjs/db-query"
import { ItemNotFoundError, PhoneNumberNotSetError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import type { Server, SharedServer } from "./server"
import { toUnixSeconds } from "./time"

const identityVerificationSessionUserPhoneNumberQuery = `SELECT user.phone_number FROM identity_verification_session
INNER JOIN auth_session ON identity_verification_session.auth_session_id = auth_session.id
INNER JOIN user ON auth_session.user_id = user.id
WHERE identity_verification_session.id = ?`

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
      {
        statement: identityVerificationSessionUserPhoneNumberQuery,
        params: [identityVerificationSessionId]
      },
      {
        statement: `UPDATE identity_verification_session SET phone_code_hash = ?, phone_code_salt = ?, phone_code_created_at = ?
WHERE id = ?
AND EXISTS (SELECT 1 FROM auth_session INNER JOIN user ON auth_session.user_id = user.id WHERE auth_session.id = identity_verification_session.auth_session_id AND user.phone_number IS NOT NULL)`,
        params: [
          phoneCodeHash,
          phoneCodeSalt,
          toUnixSeconds(new Date()),
          identityVerificationSessionId
        ]
      }
    ])
  } catch (error) {
    throw new Error(`failed to update identity_verification_session table: ${String(error)}`)
  }

  const [row] = results[0] ?? []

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
  const result = await server.database.query(
    "UPDATE identity_verification_session SET phone_code_hash = NULL, phone_code_salt = NULL, phone_code_created_at = NULL WHERE id = ? RETURNING id",
    [identityVerificationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
