import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasswordUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import {
  createNotPasskeyOnlyCondition,
  createOtherSigninMethodCheck,
  createSigninMethodLockStep
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createPasswordRemovalCleanupSteps,
  createTwoFactorVerificationSessionsDeletionSteps
} from "./two_factor"
import { hashUserPassword } from "./user"
import {
  createUserActionsDeletionStep,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification,
  setUserIdentityVerified
} from "./verification"

export interface PasswordUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // Whether it was started without a password.
  initialPassword: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passwordUpdateSession: PasswordUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordUpdateSession.secretHash)
}

export async function createPasswordUpdateSession(
  server: Server,
  authSessionId: string,
  initialPassword: boolean,
  twoFactor: boolean
): Promise<{
  passwordUpdateSession: PasswordUpdateSession
  passwordUpdateSessionSecret: Uint8Array
  // Null when only the current password is needed.
  identityVerificationSession: IdentityVerificationSession | null
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const passwordUpdateSession: PasswordUpdateSession = {
    id,
    authSessionId,
    secretHash,
    identityVerified: false,
    initialPassword,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasswordUpdate,
      passwordUpdateSession.id,
      now
    )

  const identityVerificationRequired =
    twoFactor || (server.passwordlessIdentityVerification && initialPassword)

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: passwordUpdateSession.id,
      action: initialPassword ? "initial_password_update" : "password_update",
      authSessionId,
      secretHash: passwordUpdateSession.secretHash,
      createdAt: now
    }),
    ...(identityVerificationRequired
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    passwordUpdateSession,
    passwordUpdateSessionSecret: secret,
    identityVerificationSession: identityVerificationRequired ? identityVerificationSession : null,
    identityVerificationSessionSecret
  }
}

export async function getPasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<PasswordUpdateSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: passwordUpdateSessionId,
      action: { in: ["password_update", "initial_password_update"] },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "createdAt", "action"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const passwordUpdateSession: PasswordUpdateSession = {
    id: passwordUpdateSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    initialPassword: record.action === "initial_password_update",
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return passwordUpdateSession
}

export class InvalidPasswordUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid password update session token")
  }
}

export async function validatePasswordUpdateSessionToken(
  server: Server,
  passwordUpdateSessionToken: string
): Promise<PasswordUpdateSession> {
  let passwordUpdateSessionId: string
  let passwordUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: passwordUpdateSessionId, sessionSecret: passwordUpdateSessionSecret } =
      parseSessionToken(passwordUpdateSessionToken))
  } catch {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  let passwordUpdateSession: PasswordUpdateSession

  try {
    passwordUpdateSession = await getPasswordUpdateSession(server, passwordUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordUpdateSessionTokenError()
    }

    throw new Error(`failed to get password update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passwordUpdateSession, passwordUpdateSessionSecret)) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  return passwordUpdateSession
}

export const passwordUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.passwordUpdateSessionToken

export async function validateRequestPasswordUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{ passwordUpdateSession: PasswordUpdateSession; passwordUpdateSessionToken: string }> {
  const passwordUpdateSessionToken = getServerCookie(
    server,
    passwordUpdateSessionTokenCookieName,
    request
  )

  if (passwordUpdateSessionToken === null) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  const passwordUpdateSession = await validatePasswordUpdateSessionToken(
    server,
    passwordUpdateSessionToken
  )

  return { passwordUpdateSession, passwordUpdateSessionToken }
}

export async function setPasswordUpdateSessionAsUserIdentityVerified(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, passwordUpdateSessionId, "password_update")
}

export async function completePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
  userId: string,
  newUserPassword: string
): Promise<void> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  const session = { id: passwordUpdateSessionId, userId, identityVerified: true }

  const when: Check[] = [
    { exists: "user", where: { id: userId, ...createNotPasskeyOnlyCondition(server) } },
    {
      anyOf: [
        [{ exists: "verification", where: { ...session, action: "password_update" } }],
        [
          { exists: "verification", where: { ...session, action: "initial_password_update" } },
          { exists: "user", where: { id: userId, passwordHash: null } }
        ]
      ]
    }
  ]

  let count: number | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStep(userId),
      // Before the password is saved, while the checks still show whether it will be. If another
      // request saved a first password already, sign-ins with that one have to stay.
      ...createTwoFactorVerificationSessionsDeletionSteps(server, userId, when),
      // A first password replaces nothing.
      createUserActionsDeletionStep(userId, passwordUpdateSessionId, [
        { exists: "user", where: { id: userId, passwordHash: { not: null } } },
        ...when
      ]),
      {
        update: "user",
        where: { id: userId },
        when,
        set: {
          passwordHash: newUserPasswordHash,
          passwordSalt: newUserPasswordSalt,
          updatedAt: { max: toUnixSeconds(new Date()) }
        },
        result: "count"
      },
      createVerificationDeletionStep({
        ...session,
        action: { in: ["password_update", "initial_password_update"] }
      })
    ])

    count = results.at(-2)
  } catch (error) {
    throw new Error(`failed to complete password update: ${String(error)}`)
  }

  if (count === undefined || count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completePasswordRemoval(
  server: Server,
  passwordUpdateSessionId: string,
  userId: string
): Promise<void> {
  const userWithPassword = {
    id: userId,
    passwordHash: { not: null },
    ...createNotPasskeyOnlyCondition(server)
  }

  const verified = {
    id: passwordUpdateSessionId,
    action: "password_update",
    userId,
    identityVerified: true
  }

  const when: Check[] = [
    { exists: "user", where: userWithPassword },
    { exists: "verification", where: verified },
    createOtherSigninMethodCheck(server, userId, { password: true })
  ]

  const results = await server.database.transaction([
    createSigninMethodLockStep(userId),
    { count: "user", where: userWithPassword },
    ...createPasswordRemovalCleanupSteps(server, userId, passwordUpdateSessionId, when),
    {
      update: "user",
      where: { id: userId },
      when,
      set: {
        passwordHash: null,
        passwordSalt: null,
        ...(server.twoFactor && { twoFactorEnabled: false }),
        updatedAt: { max: toUnixSeconds(new Date()) }
      },
      result: "count"
    },
    { ...createVerificationDeletionStep(verified), result: "count" }
  ])

  const [, passwordCount] = results
  const [removedCount = 0, verificationCount = 0] = results.slice(-2)

  if (passwordCount < 1 || verificationCount < 1) {
    throw new ItemNotFoundError()
  }

  if (removedCount < 1) {
    throw new LastSigninMethodError()
  }
}

export async function deletePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passwordUpdateSessionId, "password_update")
}
