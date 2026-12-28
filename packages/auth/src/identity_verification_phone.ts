import { parent } from "./database_adapter"
import { ItemNotFoundError, PhoneNumberNotSetError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { revokeIdentityVerificationSessionCode } from "./identity_verification"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import type { Server, SharedServer } from "./server"
import {
  createCodeInsertStep,
  createVerificationUserLockStep,
  replaceSingletonVerifications
} from "./verification"

export async function getIdentityVerificationSessionUserPhoneNumber(
  server: SharedServer,
  identityVerificationSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: identityVerificationSessionId, action: "identity_verification" },
    select: ["id"],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: server.phoneNumber ? ["phoneNumber"] : []
      }
    }
  })

  const phoneNumber = record?.user?.phoneNumber ?? null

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

  let record

  try {
    ;[, record] = await replaceSingletonVerifications(server, [
      createVerificationUserLockStep(identityVerificationSessionId),
      {
        findOne: "verification",
        where: { id: identityVerificationSessionId, action: "identity_verification" },
        select: ["id"],
        include: {
          user: { table: "user", where: { id: parent("userId") }, select: ["phoneNumber"] }
        }
      },
      createCodeInsertStep(
        server,
        identityVerificationSessionId,
        "identity_verification",
        "phone_code",
        phoneCodeHash,
        phoneCodeSalt,
        { phoneNumber: { not: null } }
      )
    ])
  } catch (error) {
    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (record === null || record.user === null) {
    throw new ItemNotFoundError()
  }

  const { phoneNumber } = record.user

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
