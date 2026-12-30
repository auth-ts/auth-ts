import type { DatabaseRecords, SelectedFields } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"

/** What the authenticator made. */
export type PasskeyCredential = Pick<
  DatabaseRecords["passkey"],
  | "webauthnCredentialId"
  | "cosePublicKey"
  | "webauthnAuthenticatorId"
  | "backupEligible"
  | "signCount"
>

// A passkey that is being registered has the same ones in its verification.
export const passkeyCredentialFields = [
  "webauthnCredentialId",
  "cosePublicKey",
  "webauthnAuthenticatorId",
  "backupEligible",
  "signCount"
] as const

/** A passkey that is being registered. Everything is null before the authenticator made it. */
export interface PendingPasskey {
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  passkeyBackupEligible: boolean | null
  passkeySignCount: number | null
}

export function createPendingPasskey(
  record: Partial<Pick<DatabaseRecords["verification"], keyof PasskeyCredential>>
): PendingPasskey {
  return {
    passkeyWebauthnCredentialId: record.webauthnCredentialId ?? null,
    passkeyCOSEPublicKey: record.cosePublicKey ?? null,
    passkeyWebauthnAuthenticatorId: record.webauthnAuthenticatorId ?? null,
    passkeyBackupEligible: record.backupEligible ?? null,
    passkeySignCount: record.signCount ?? null
  }
}

/** Null if anything is missing. All of it is saved at once. */
export function getPendingPasskeyCredential({
  passkeyWebauthnCredentialId: webauthnCredentialId,
  passkeyCOSEPublicKey: cosePublicKey,
  passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId,
  passkeyBackupEligible: backupEligible,
  passkeySignCount: signCount
}: PendingPasskey): PasskeyCredential | null {
  return webauthnCredentialId === null ||
    cosePublicKey === null ||
    webauthnAuthenticatorId === null ||
    backupEligible === null ||
    signCount === null
    ? null
    : { webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, backupEligible, signCount }
}

export interface Passkey extends PasskeyCredential {
  id: string
  userId: string
  // What the authenticator returns when the user signs in. The user ID in UTF-8 unless the database
  // makes the user IDs.
  webauthnUserHandle: string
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

function getPasskeyFields(server: SharedServer) {
  return [
    "id",
    "userId",
    ...passkeyCredentialFields,
    "name",
    "createdAt",
    ...(server.webauthnUserHandles ? (["webauthnUserHandle"] as const) : [])
  ] as const
}

function createPasskey(
  record: SelectedFields<"passkey", ReturnType<typeof getPasskeyFields>>
): Passkey {
  return {
    ...record,
    webauthnUserHandle: record.webauthnUserHandle ?? record.userId,
    createdAt: record.createdAt
  }
}

// Every passkey of a user has the same one, or a password manager would show another account. Only a
// user without any passkey gets a new one.
export function getWebauthnUserHandle(
  server: SharedServer,
  userId: string,
  passkey: { webauthnUserHandle: string | null } | null | undefined
): string {
  return server.webauthnUserHandles && !passkey
    ? generateItemId()
    : (passkey?.webauthnUserHandle ?? userId)
}

export async function getPasskeyCountAndWebauthnUserHandle(
  server: SharedServer,
  userId: string
): Promise<{ count: number; webauthnUserHandle: string }> {
  if (!server.webauthnUserHandles) {
    return { count: await getUserPasskeyCount(server, userId), webauthnUserHandle: userId }
  }

  const passkeys = await server.database.findMany("passkey", {
    where: { userId },
    select: ["webauthnUserHandle"]
  })

  return {
    count: passkeys.length,
    webauthnUserHandle: getWebauthnUserHandle(server, userId, passkeys[0])
  }
}

export async function getPasskey(server: SharedServer, passkeyId: string): Promise<Passkey> {
  if (!server.authMethods.passkey) {
    throw new ItemNotFoundError()
  }

  const record = await server.database.findOne("passkey", {
    where: { id: passkeyId },
    select: getPasskeyFields(server)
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
    select: getPasskeyFields(server)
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
    select: getPasskeyFields(server)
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

/** Neither its ID nor its key can belong to another passkey. */
export async function checkPasskeyCredentialAvailability(
  server: Server,
  { webauthnCredentialId, cosePublicKey }: PasskeyCredential
): Promise<boolean> {
  const count = await server.database.count("passkey", {
    where: { or: [{ webauthnCredentialId }, { cosePublicKey }] }
  })

  return count < 1
}

export async function getUserPasskeyCount(server: SharedServer, userId: string): Promise<number> {
  return server.authMethods.passkey
    ? await server.database.count("passkey", { where: { userId } })
    : 0
}
