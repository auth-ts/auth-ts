import type { DatabaseRecords } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import type { Server, SharedServer } from "./server"
import { fromUnixSeconds } from "./time"

export interface Passkey {
  id: string
  userId: string
  webauthnCredentialId: Uint8Array
  cosePublicKey: Uint8Array
  webauthnAuthenticatorId: Uint8Array
  name: string
  createdAt: Date
}

export function verifyPasskeyNamePattern(passkeyName: string): boolean {
  if (passkeyName.length < 1 || passkeyName.length > 50) {
    return false
  }

  for (const char of passkeyName) {
    if (char < " " || char > "~") {
      return false
    }

    if (char === '"') {
      return false
    }
  }

  if (passkeyName[0] === " " || passkeyName[passkeyName.length - 1] === " ") {
    return false
  }

  return true
}

const passkeyFields = [
  "id",
  "userId",
  "webauthnCredentialId",
  "cosePublicKey",
  "webauthnAuthenticatorId",
  "name",
  "createdAt"
] as const

function createPasskey(record: DatabaseRecords["passkey"]): Passkey {
  return { ...record, createdAt: fromUnixSeconds(record.createdAt) }
}

export async function getPasskey(server: SharedServer, passkeyId: string): Promise<Passkey> {
  if (!server.authMethods.passkey) {
    throw new ItemNotFoundError()
  }

  const record = await server.database.findOne("passkey", {
    where: { id: passkeyId },
    select: passkeyFields
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return createPasskey(record)
}

export async function getPasskeyByWebauthnCredentialId(
  server: Server,
  webauthnCredentialId: Uint8Array
): Promise<Passkey> {
  const record = await server.database.findOne("passkey", {
    where: { webauthnCredentialId },
    select: passkeyFields
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return createPasskey(record)
}

export async function getUserPasskeys(server: SharedServer, userId: string): Promise<Passkey[]> {
  if (!server.authMethods.passkey) {
    return []
  }

  const records = await server.database.findMany("passkey", {
    where: { userId },
    select: passkeyFields
  })

  return records.map(createPasskey)
}

export async function setPasskeyName(
  server: Server,
  passkeyId: string,
  userId: string,
  passkeyName: string
): Promise<void> {
  const count = await server.database.update("passkey", {
    where: { id: passkeyId, userId },
    set: { name: passkeyName }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function checkPasskeyWebauthnCredentialIdAvailability(
  server: Server,
  webauthnCredentialId: Uint8Array
): Promise<boolean> {
  return (await server.database.count("passkey", { where: { webauthnCredentialId } })) < 1
}

export async function getUserPasskeyCount(server: SharedServer, userId: string): Promise<number> {
  return server.authMethods.passkey
    ? await server.database.count("passkey", { where: { userId } })
    : 0
}
