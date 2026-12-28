import type { SelectedFields } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { fromUnixSeconds } from "./time"

export interface Passkey {
  id: string
  userId: string
  // What the authenticator returns when the user signs in. The user ID in UTF-8 unless the database
  // makes the user IDs.
  webauthnUserHandle: string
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

function getPasskeyFields(server: SharedServer) {
  return [
    "id",
    "userId",
    "webauthnCredentialId",
    "cosePublicKey",
    "webauthnAuthenticatorId",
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
    createdAt: fromUnixSeconds(record.createdAt)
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
