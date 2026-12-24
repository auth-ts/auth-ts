import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAccountDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  setUserIdentityVerified,
  createUserVerificationInsertStep,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface AccountDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  accountDeletionSession: AccountDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), accountDeletionSession.secretHash)
}

export async function createAccountDeletionSession(
  server: Server,
  authSessionId: string
): Promise<{
  accountDeletionSession: AccountDeletionSession
  accountDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const accountDeletionSessionSecret = generateSessionSecret()

  const accountDeletionSession: AccountDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(accountDeletionSessionSecret),
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionAccountDeletion,
      accountDeletionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: accountDeletionSession.id,
      action: "account_deletion",
      authSessionId,
      secretHash: accountDeletionSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    accountDeletionSession,
    accountDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string
): Promise<AccountDeletionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: accountDeletionSessionId,
      action: "account_deletion",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const accountDeletionSession: AccountDeletionSession = {
    id: accountDeletionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return accountDeletionSession
}

export class InvalidAccountDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid account deletion session token")
  }
}

export async function validateAccountDeletionSessionToken(
  server: Server,
  accountDeletionSessionToken: string
): Promise<AccountDeletionSession> {
  let accountDeletionSessionId: string
  let accountDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: accountDeletionSessionId, sessionSecret: accountDeletionSessionSecret } =
      parseSessionToken(accountDeletionSessionToken))
  } catch {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  let accountDeletionSession: AccountDeletionSession

  try {
    accountDeletionSession = await getAccountDeletionSession(server, accountDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAccountDeletionSessionTokenError()
    }

    throw new Error(`failed to get account deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(accountDeletionSession, accountDeletionSessionSecret)) {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  return accountDeletionSession
}

export const accountDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.accountDeletionSessionToken

export async function validateRequestAccountDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  accountDeletionSession: AccountDeletionSession
  accountDeletionSessionToken: string
}> {
  const accountDeletionSessionToken = getServerCookie(
    server,
    accountDeletionSessionTokenCookieName,
    request
  )

  if (accountDeletionSessionToken === null) {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  const accountDeletionSession = await validateAccountDeletionSessionToken(
    server,
    accountDeletionSessionToken
  )

  return { accountDeletionSession, accountDeletionSessionToken }
}

export async function setAccountDeletionSessionAsUserIdentityVerified(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, accountDeletionSessionId, "account_deletion")
}

export async function completeAccountDeletion(
  server: Server,
  accountDeletionSessionId: string,
  userId: string
): Promise<void> {
  const { passkey, oauth } = server.authMethods

  const when: Check[] = [
    {
      exists: "verification",
      where: {
        id: accountDeletionSessionId,
        action: "account_deletion",
        userId,
        identityVerified: true
      }
    }
  ]

  // Some databases don't enforce foreign keys, so the user's records are deleted here too. The
  // checks read this verification, so session (which cascades to verification) and verification
  // are deleted after user.
  const results = await server.database.transaction([
    createSigninMethodLockStep(userId),
    ...(server.twoFactor ? [{ delete: "twoFactor", where: { userId }, when } as const] : []),
    ...(passkey ? [{ delete: "passkey", where: { userId }, when } as const] : []),
    ...(server.recoveryCodeTables
      ? [{ delete: "recoveryCode", where: { userId }, when } as const]
      : []),
    ...(oauth ? [{ delete: "oauthAccount", where: { userId }, when } as const] : []),
    { delete: "user", where: { id: userId }, when, result: "count" },
    { delete: "session", where: { userId }, when },
    { delete: "verification", where: { userId }, when }
  ])

  const count = results.at(-3) as number

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, accountDeletionSessionId, "account_deletion")
}
