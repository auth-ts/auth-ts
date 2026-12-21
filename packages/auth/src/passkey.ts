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

export async function getPasskey(server: SharedServer, passkeyId: string): Promise<Passkey> {
  const row = await server.database.queryOne(
    "SELECT user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at FROM passkey WHERE id = ?",
    [passkeyId]
  )
  if (row === null) {
    throw new ItemNotFoundError()
  }
  return {
    id: passkeyId,
    userId: row.string(0),
    webauthnCredentialId: row.bytes(1),
    cosePublicKey: row.bytes(2),
    webauthnAuthenticatorId: row.bytes(3),
    name: row.string(4),
    createdAt: fromUnixSeconds(row.number(5))
  }
}

export async function getPasskeyByWebauthnCredentialId(
  server: Server,
  webauthnCredentialId: Uint8Array
): Promise<Passkey> {
  const row = await server.database.queryOne(
    "SELECT id, user_id, cose_public_key, webauthn_authenticator_id, name, created_at FROM passkey WHERE webauthn_credential_id = ?",
    [webauthnCredentialId]
  )
  if (row === null) {
    throw new ItemNotFoundError()
  }
  return {
    id: row.string(0),
    userId: row.string(1),
    webauthnCredentialId,
    cosePublicKey: row.bytes(2),
    webauthnAuthenticatorId: row.bytes(3),
    name: row.string(4),
    createdAt: fromUnixSeconds(row.number(5))
  }
}

export async function getUserPasskeys(server: SharedServer, userId: string): Promise<Passkey[]> {
  const rows = await server.database.query(
    "SELECT id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at FROM passkey WHERE user_id = ?",
    [userId]
  )
  const passkeys: Passkey[] = []
  for (const row of rows) {
    passkeys.push({
      id: row.string(0),
      userId,
      webauthnCredentialId: row.bytes(1),
      cosePublicKey: row.bytes(2),
      webauthnAuthenticatorId: row.bytes(3),
      name: row.string(4),
      createdAt: fromUnixSeconds(row.number(5))
    })
  }
  return passkeys
}

export async function getUserPasskeyWebauthnCredentialIds(
  server: Server,
  userId: string
): Promise<Uint8Array[]> {
  const rows = await server.database.query(
    "SELECT webauthn_credential_id FROM passkey WHERE user_id = ?",
    [userId]
  )
  const webauthnCredentialIds: Uint8Array[] = []
  for (const row of rows) {
    webauthnCredentialIds.push(row.bytes(0))
  }
  return webauthnCredentialIds
}

export async function checkPasskeyWebauthnCredentialIdAvailability(
  server: Server,
  webauthnCredentialId: Uint8Array
): Promise<boolean> {
  const row = await server.database.queryOneOrThrow(
    "SELECT count(*) FROM passkey WHERE webauthn_credential_id = ?",
    [webauthnCredentialId]
  )
  return row.number(0) < 1
}

export async function getUserPasskeyCount(server: SharedServer, userId: string): Promise<number> {
  const row = await server.database.queryOneOrThrow(
    "SELECT count(*) FROM passkey WHERE user_id = ?",
    [userId]
  )
  return row.number(0)
}
