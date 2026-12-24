import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { hashEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionEmailAddressUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCheck, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  anyUserActions,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification,
  setUserIdentityVerified
} from "./verification"

export interface EmailAddressUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  newEmailAddress: string | null
  newEmailAddressVerificationCodeHash: Uint8Array | null
  newEmailAddressVerificationCodeSalt: Uint8Array | null
  createdAt: Date
}

// Only looked up for the action that finishes the change.
interface EmailAddressAvailability {
  newEmailAddressAvailable?: boolean
}

function compareSecretAgainstHash(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailAddressUpdateSession.secretHash)
}

export async function createEmailAddressUpdateSession(
  server: Server,
  authSessionId: string
): Promise<{
  emailAddressUpdateSession: EmailAddressUpdateSession
  emailAddressUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const emailAddressUpdateSessionSecret = generateSessionSecret()

  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(emailAddressUpdateSessionSecret),
    identityVerified: false,
    newEmailAddress: null,
    newEmailAddressVerificationCodeHash: null,
    newEmailAddressVerificationCodeSalt: null,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionEmailAddressUpdate,
      emailAddressUpdateSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: emailAddressUpdateSession.id,
      action: "email_address_update",
      authSessionId,
      secretHash: emailAddressUpdateSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    emailAddressUpdateSession,
    emailAddressUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string,
  withAvailability = false
): Promise<EmailAddressUpdateSession & EmailAddressAvailability> {
  const record = await server.database.findOne("verification", {
    where: {
      id: emailAddressUpdateSessionId,
      action: "email_address_update",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "sessionId",
      "secretHash",
      "identityVerified",
      "identifier",
      "codeHash",
      "codeSalt",
      "createdAt"
    ],
    include: {
      ...(withAvailability && {
        newEmailAddressUser: {
          table: "user",
          where: { emailAddress: parent("identifier") },
          select: []
        }
      })
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: emailAddressUpdateSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    newEmailAddress: record.identifier,
    newEmailAddressVerificationCodeHash: record.codeHash,
    newEmailAddressVerificationCodeSalt: record.codeSalt,
    createdAt: fromUnixSeconds(record.createdAt),
    ...(withAvailability && { newEmailAddressAvailable: record.newEmailAddressUser === null })
  }
}

export class InvalidEmailAddressUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid email address update session token")
  }
}

export async function validateEmailAddressUpdateSessionToken(
  server: Server,
  emailAddressUpdateSessionToken: string,
  withAvailability = false
): Promise<EmailAddressUpdateSession & EmailAddressAvailability> {
  let emailAddressUpdateSessionId: string
  let emailAddressUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: emailAddressUpdateSessionId, sessionSecret: emailAddressUpdateSessionSecret } =
      parseSessionToken(emailAddressUpdateSessionToken))
  } catch {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  let emailAddressUpdateSession

  try {
    emailAddressUpdateSession = await getEmailAddressUpdateSession(
      server,
      emailAddressUpdateSessionId,
      withAvailability
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailAddressUpdateSessionTokenError()
    }

    throw new Error(`failed to get email address update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(emailAddressUpdateSession, emailAddressUpdateSessionSecret)) {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  return emailAddressUpdateSession
}

export const emailAddressUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.emailAddressUpdateSessionToken

export async function validateRequestEmailAddressUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  emailAddressUpdateSession: EmailAddressUpdateSession
  emailAddressUpdateSessionToken: string
}> {
  const emailAddressUpdateSessionToken = getServerCookie(
    server,
    emailAddressUpdateSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (emailAddressUpdateSessionToken === null || !server.emailAddress) {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  const emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
    server,
    emailAddressUpdateSessionToken
  )

  return { emailAddressUpdateSession, emailAddressUpdateSessionToken }
}

export async function setEmailAddressUpdateAsUserIdentityVerified(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, emailAddressUpdateSessionId, "email_address_update")
}

export async function setEmailAddressUpdateSessionNewEmailAddress(
  server: Server,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): Promise<string> {
  const newEmailAddressVerificationCode = generateEmailAddressVerificationCode()
  const newEmailAddressVerificationCodeSalt = generateHashingSalt()

  const newEmailAddressVerificationCodeHash = await hashEmailCode(
    server,
    newEmailAddressVerificationCode,
    newEmailAddressVerificationCodeSalt
  )

  const count = await server.database.update("verification", {
    where: { id: emailAddressUpdateSessionId, action: "email_address_update", identifier: null },
    set: {
      identifier: newEmailAddress,
      codeHash: newEmailAddressVerificationCodeHash,
      codeSalt: newEmailAddressVerificationCodeSalt
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return newEmailAddressVerificationCode
}

export async function replaceEmailAddressUpdateSessionNewEmailAddressVerificationCode(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<string> {
  const newEmailAddressVerificationCode = generateEmailAddressVerificationCode()
  const newEmailAddressVerificationCodeSalt = generateHashingSalt()

  const newEmailAddressVerificationCodeHash = await hashEmailCode(
    server,
    newEmailAddressVerificationCode,
    newEmailAddressVerificationCodeSalt
  )

  const count = await server.database.update("verification", {
    where: {
      id: emailAddressUpdateSessionId,
      action: "email_address_update",
      identifier: { not: null }
    },
    set: {
      codeHash: newEmailAddressVerificationCodeHash,
      codeSalt: newEmailAddressVerificationCodeSalt
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return newEmailAddressVerificationCode
}

export async function completeEmailAddressUpdate(
  server: Server,
  emailAddressUpdateSession: EmailAddressUpdateSession,
  userId: string,
  newEmailAddressVerificationCodeHash: Uint8Array
): Promise<string | null> {
  const { id, newEmailAddress } = emailAddressUpdateSession

  if (newEmailAddress === null) {
    throw new ItemNotFoundError()
  }

  const completable = {
    id,
    action: "email_address_update",
    userId,
    identifier: newEmailAddress,
    identityVerified: true,
    codeHash: newEmailAddressVerificationCodeHash
  }

  const verified: Check[] = [{ exists: "verification", where: completable }]

  const when: Check[] = [
    { exists: "user", where: { id: userId, emailAddress: { not: newEmailAddress } } },
    ...verified
  ]

  let user

  try {
    ;[, user] = await server.database.transaction([
      // First, like every change of the two-step methods. Both end remembered devices, and in another
      // order each could wait for what the other has.
      createSigninMethodLockStep(userId),
      { findOne: "user", where: { id: userId }, when: verified, select: ["emailAddress"] },
      // Codes sent to the old email address stop working, and so does what they were used for. This is
      // before the update, while it still shows whether anything changes. If another request saved the
      // same one already, sign-ins with that one have to stay.
      createVerificationDeletionStep(
        {
          userId,
          id: { not: id },
          action: {
            in: [
              ...anyUserActions,
              "two_factor_verification_email_code",
              "email_code_signin",
              "password_reset",
              "username_password_reset"
            ]
          }
        },
        when
      ),
      ...(server.twoFactor
        ? [
            createVerificationDeletionStep({ userId, action: "remembered_device" }, [
              ...when,
              { exists: "twoFactor", where: { userId, method: "email_code" } }
            ])
          ]
        : []),
      {
        update: "user",
        where: {
          id: userId,
          or: [{ emailAddress: null }, { emailAddress: { not: newEmailAddress } }]
        },
        when: verified,
        set: { emailAddress: newEmailAddress, updatedAt: { max: toUnixSeconds(new Date()) } }
      },
      createVerificationDeletionStep(completable, verified)
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete email address update: ${String(error)}`)
  }

  if (user === null) {
    throw new ItemNotFoundError()
  }

  return user.emailAddress
}

export async function completeEmailAddressRemoval(
  server: Server,
  emailAddressUpdateSessionId: string,
  userId: string
): Promise<string> {
  const removable = {
    id: emailAddressUpdateSessionId,
    action: "email_address_update",
    userId,
    identifier: null,
    identityVerified: true
  }

  const when: Check[] = [
    { exists: "user", where: { id: userId, emailAddress: { not: null } } },
    ...(server.twoFactor
      ? [{ missing: "twoFactor", where: { userId, method: "email_code" } } as const]
      : []),
    { exists: "verification", where: removable },
    createOtherSigninMethodCheck(server, userId, { emailAddress: true })
  ]

  const [, user, , removedCount, verificationCount] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    { findOne: "user", where: { id: userId }, select: ["emailAddress"] },
    // Before the update, while this still shows whether anything will be removed.
    createVerificationDeletionStep(
      {
        userId,
        id: { not: emailAddressUpdateSessionId },
        action: {
          in: [...anyUserActions, "email_code_signin", "password_reset", "username_password_reset"]
        }
      },
      when
    ),
    {
      update: "user",
      where: { id: userId },
      when,
      set: { emailAddress: null, updatedAt: { max: toUnixSeconds(new Date()) } },
      result: "count"
    },
    { ...createVerificationDeletionStep(removable), result: "count" }
  ])

  if (user === null || user.emailAddress === null || verificationCount < 1) {
    throw new ItemNotFoundError()
  }

  if (removedCount < 1) {
    throw new LastSigninMethodError()
  }

  return user.emailAddress
}

export async function deleteEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, emailAddressUpdateSessionId, "email_address_update")
}
