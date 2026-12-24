import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionTwoFactorRegistration
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createNotPasskeyOnlyCondition, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { createFirstRecoveryCodes } from "./recovery_code"
import { generateTOTPKey } from "./totp"
import { decryptTOTPKey, encryptTOTPKey } from "./totp_key_encryption"
import { createTwoFactorChangeDeletionSteps, createTwoFactorInsertSteps } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createCodeIncludes,
  createCodeInsertStep,
  createUserVerificationInsertStep,
  deleteUserVerification,
  insertRelatedVerification,
  insertUserVerification
} from "./verification"

export interface TwoFactorRegistrationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  totpKeyIssued: boolean
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  phoneCodeCreatedAt: Date | null
  createdAt: Date
}

export async function createTwoFactorRegistrationSession(
  server: Server,
  authSessionId: string
): Promise<{
  twoFactorRegistrationSessionId: string
  twoFactorRegistrationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const twoFactorRegistrationSessionId = generateItemId()
  const twoFactorRegistrationSessionSecret = generateSessionSecret()

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionTwoFactorRegistration,
      twoFactorRegistrationSessionId,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: twoFactorRegistrationSessionId,
      action: "two_factor_registration",
      authSessionId,
      secretHash: hashSessionSecret(twoFactorRegistrationSessionSecret),
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    twoFactorRegistrationSessionId,
    twoFactorRegistrationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getTwoFactorRegistrationSession(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<TwoFactorRegistrationSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: twoFactorRegistrationSessionId,
      action: "two_factor_registration",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "sessionId",
      "secretHash",
      "identityVerified",
      "createdAt",
      ...(server.twoFactorTOTP ? (["totpKey"] as const) : [])
    ],
    include: createCodeIncludes(
      "two_factor_registration",
      server.twoFactorEmailCode,
      server.twoFactorPhoneCode
    )
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const { emailCode = null, phoneCode = null } = record

  const twoFactorRegistrationSession: TwoFactorRegistrationSession = {
    id: twoFactorRegistrationSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    totpKeyIssued: server.twoFactorTOTP && record.totpKey !== null,
    emailCodeHash: emailCode?.codeHash ?? null,
    emailCodeSalt: emailCode?.codeSalt ?? null,
    phoneCodeHash: phoneCode?.codeHash ?? null,
    phoneCodeSalt: phoneCode?.codeSalt ?? null,
    phoneCodeCreatedAt: phoneCode === null ? null : fromUnixSeconds(phoneCode.createdAt),
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return twoFactorRegistrationSession
}

export class InvalidTwoFactorRegistrationSessionTokenError extends Error {
  constructor() {
    super("invalid two factor registration session token")
  }
}

export async function validateTwoFactorRegistrationSessionToken(
  server: Server,
  twoFactorRegistrationSessionToken: string
): Promise<TwoFactorRegistrationSession> {
  let twoFactorRegistrationSessionId: string
  let twoFactorRegistrationSessionSecret: Uint8Array

  try {
    ;({
      sessionId: twoFactorRegistrationSessionId,
      sessionSecret: twoFactorRegistrationSessionSecret
    } = parseSessionToken(twoFactorRegistrationSessionToken))
  } catch {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  let twoFactorRegistrationSession: TwoFactorRegistrationSession

  try {
    twoFactorRegistrationSession = await getTwoFactorRegistrationSession(
      server,
      twoFactorRegistrationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidTwoFactorRegistrationSessionTokenError()
    }

    throw new Error(`failed to get two factor registration session: ${String(error)}`)
  }

  if (
    !constantTimeCompare(
      hashSessionSecret(twoFactorRegistrationSessionSecret),
      twoFactorRegistrationSession.secretHash
    )
  ) {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  return twoFactorRegistrationSession
}

export async function validateRequestTwoFactorRegistrationSessionToken(
  server: Server,
  request: Request
): Promise<{
  twoFactorRegistrationSession: TwoFactorRegistrationSession
  twoFactorRegistrationSessionToken: string
}> {
  const twoFactorRegistrationSessionToken = getServerCookie(
    server,
    sessionTokenCookieNames.twoFactorRegistrationSessionToken,
    request
  )

  // The table only exists with the option.
  if (twoFactorRegistrationSessionToken === null || !server.twoFactor) {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  const twoFactorRegistrationSession = await validateTwoFactorRegistrationSessionToken(
    server,
    twoFactorRegistrationSessionToken
  )

  return { twoFactorRegistrationSession, twoFactorRegistrationSessionToken }
}

export async function deleteTwoFactorRegistrationSession(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<void> {
  await deleteUserVerification(server, twoFactorRegistrationSessionId, "two_factor_registration")
}

export async function issueTwoFactorRegistrationSessionTOTPKey(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string
): Promise<Uint8Array> {
  const totpKey = generateTOTPKey()

  const count = await server.database.update("verification", {
    where: {
      id: twoFactorRegistrationSessionId,
      action: "two_factor_registration",
      identityVerified: true
    },
    set: { totpKey: await encryptTOTPKey(server, userId, totpKey) }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return totpKey
}

export async function getTwoFactorRegistrationSessionTOTPKey(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string
): Promise<{ totpKey: Uint8Array; encryptedTOTPKey: Uint8Array }> {
  const record = await server.database.findOne("verification", {
    where: { id: twoFactorRegistrationSessionId, action: "two_factor_registration" },
    select: ["totpKey"]
  })

  if (record === null || record.totpKey === null) {
    throw new ItemNotFoundError()
  }

  const { totpKey } = await decryptTOTPKey(server, userId, record.totpKey)
  return { totpKey, encryptedTOTPKey: record.totpKey }
}

export async function issueTwoFactorRegistrationSessionEmailCode(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userEmailAddress: string
): Promise<string> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  await insertRelatedVerification(
    server,
    twoFactorRegistrationSessionId,
    createCodeInsertStep(
      twoFactorRegistrationSessionId,
      "two_factor_registration",
      "email_code",
      emailCodeHash,
      emailCodeSalt,
      { emailAddress: userEmailAddress },
      { identityVerified: true }
    )
  )

  return emailCode
}

export async function issueTwoFactorRegistrationSessionPhoneCode(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userPhoneNumber: string
): Promise<string> {
  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  await insertRelatedVerification(
    server,
    twoFactorRegistrationSessionId,
    createCodeInsertStep(
      twoFactorRegistrationSessionId,
      "two_factor_registration",
      "phone_code",
      phoneCodeHash,
      phoneCodeSalt,
      { phoneNumber: userPhoneNumber },
      { identityVerified: true }
    )
  )

  return phoneCode
}

// Adds the method, or replaces the same one. Every other method stays.
// Returns new recovery codes when the user has none left, and null otherwise.
export async function completeTwoFactorRegistration(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod,
  // The key and the time step of the code that verified it.
  totpCredential: { totpKey: Uint8Array; encryptedTOTPKey: Uint8Array; timeStep: number } | null,
  codeHash: Uint8Array | null = null
): Promise<string[] | null> {
  const now = getCurrentTimeSecondPrecision()

  const when: Check[] = [
    {
      exists: "verification",
      where: {
        id: twoFactorRegistrationSessionId,
        action: "two_factor_registration",
        userId,
        identityVerified: true,
        ...(totpCredential !== null && { totpKey: totpCredential.encryptedTOTPKey })
      }
    },
    ...(twoFactorMethod !== "totp" && codeHash !== null
      ? [
          {
            exists: "verification",
            where: {
              targetId: twoFactorRegistrationSessionId,
              action: `two_factor_registration_${twoFactorMethod}` as
                | "two_factor_registration_email_code"
                | "two_factor_registration_phone_code",
              codeHash
            }
          } as const
        ]
      : []),
    {
      exists: "user",
      where: {
        id: userId,
        passwordHash: { not: null },
        ...(twoFactorMethod === "email_code" && { emailAddress: { not: null } }),
        ...(twoFactorMethod === "phone_code" && { phoneNumber: { not: null } }),
        ...createNotPasskeyOnlyCondition(server)
      }
    }
  ]

  const { recoveryCodes, steps } = createFirstRecoveryCodes(userId, when, now)

  const encryptedTOTPKey =
    totpCredential === null ? null : await encryptTOTPKey(server, userId, totpCredential.totpKey)

  const results = await server.database.transaction([
    createSigninMethodLockStep(userId),
    ...createTwoFactorInsertSteps(
      userId,
      twoFactorMethod,
      totpCredential === null || encryptedTOTPKey === null
        ? null
        : { encryptedTOTPKey, lastUsedTimeStep: totpCredential.timeStep },
      now,
      when
    ),
    ...steps,
    // Another method may have turned it on already. Then nothing in this record changes.
    {
      update: "user",
      where: { id: userId, twoFactorEnabled: false },
      when,
      set: { twoFactorEnabled: true, updatedAt: { max: toUnixSeconds(new Date()) } }
    },
    ...createTwoFactorChangeDeletionSteps(userId, null, when)
  ])

  const [, , insertedCount = 0, recoveryCodeCount = 0] = results

  if (insertedCount < 1) {
    throw new ItemNotFoundError()
  }

  return recoveryCodeCount > 0 ? recoveryCodes : null
}
