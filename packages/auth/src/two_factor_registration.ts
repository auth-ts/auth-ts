import { sessionTokenCookieNames } from "./action_definitions"
import type { Check } from "./database_adapter"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  identityVerificationSessionVerifyingActionTwoFactorRegistration,
  insertUserChange
} from "./identity_verification"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { createFirstRecoveryCodes } from "./recovery_code"
import { generateTOTPCredential, type TOTPCredential } from "./totp"
import { decryptTOTPCredential, encryptTOTPCredential } from "./totp_key_encryption"
import { createTwoFactorChangeDeletionSteps, createTwoFactorInsertSteps } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createCodeIncludes,
  createCodeInsertStep,
  createUserVerificationInsertStep,
  deleteUserVerification,
  insertRelatedVerification
} from "./verification"

export interface TwoFactorRegistrationSession {
  id: string
  sessionId: string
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
  sessionId: string
): Promise<{
  twoFactorRegistrationSessionId: string
  twoFactorRegistrationSessionSecret: Uint8Array
  identityVerificationSessionId: string
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = new Date()
  const twoFactorRegistrationSessionSecret = generateSessionSecret()

  const { id, identityVerificationSessionId, identityVerificationSessionSecret } =
    await insertUserChange(
      server,
      sessionId,
      {
        verifyingAction: identityVerificationSessionVerifyingActionTwoFactorRegistration,
        insertStep: createUserVerificationInsertStep({
          action: "two_factor_registration",
          sessionId,
          secretHash: hashSessionSecret(twoFactorRegistrationSessionSecret),
          createdAt: now
        })
      },
      true
    )

  return {
    twoFactorRegistrationSessionId: id,
    twoFactorRegistrationSessionSecret,
    identityVerificationSessionId,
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
      expiresAt: { gt: new Date() }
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
    sessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    totpKeyIssued: server.twoFactorTOTP && record.totpKey !== null,
    emailCodeHash: emailCode?.codeHash ?? null,
    emailCodeSalt: emailCode?.codeSalt ?? null,
    phoneCodeHash: phoneCode?.codeHash ?? null,
    phoneCodeSalt: phoneCode?.codeSalt ?? null,
    phoneCodeCreatedAt: phoneCode?.createdAt ?? null,
    createdAt: record.createdAt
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
  return await validateFlowSessionToken(server, twoFactorRegistrationSessionToken, {
    getSession: getTwoFactorRegistrationSession,
    invalidTokenError: InvalidTwoFactorRegistrationSessionTokenError,
    label: "two factor registration session"
  })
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
): Promise<TOTPCredential> {
  const totpCredential = generateTOTPCredential(server.totp?.algorithm ?? "SHA1")

  const count = await server.database.update("verification", {
    where: {
      id: twoFactorRegistrationSessionId,
      action: "two_factor_registration",
      identityVerified: true
    },
    set: {
      totpKey: await encryptTOTPCredential(server, userId, totpCredential),
      updatedAt: { max: new Date() }
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return totpCredential
}

export async function getTwoFactorRegistrationSessionTOTPCredential(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string
): Promise<{ totpCredential: TOTPCredential; encryptedTOTPKey: Uint8Array }> {
  const record = await server.database.findOne("verification", {
    where: { id: twoFactorRegistrationSessionId, action: "two_factor_registration" },
    select: ["totpKey"]
  })

  if (record === null || record.totpKey === null) {
    throw new ItemNotFoundError()
  }

  const { totpCredential } = await decryptTOTPCredential(server, userId, record.totpKey)
  return { totpCredential, encryptedTOTPKey: record.totpKey }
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
      server,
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
      server,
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

export interface VerifiedTOTP {
  totpCredential: TOTPCredential
  encryptedTOTPKey: Uint8Array
  timeStep: number
}

// Adds the method, or replaces the same one. Every other method stays.
// Returns new recovery codes when the user has none left, and null otherwise.
export async function completeTwoFactorRegistration(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod,
  // With the time step of the code that verified it.
  verifiedTOTP: VerifiedTOTP | null,
  codeHash: Uint8Array | null = null
): Promise<string[] | null> {
  const now = new Date()

  const when: Check[] = [
    {
      exists: "verification",
      where: {
        id: twoFactorRegistrationSessionId,
        action: "two_factor_registration",
        userId,
        identityVerified: true,
        ...(verifiedTOTP !== null && { totpKey: verifiedTOTP.encryptedTOTPKey })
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
        passkeyOnly: false
      }
    }
  ]

  const { recoveryCodes, steps } = createFirstRecoveryCodes(server, userId, when, now)

  const encryptedTOTPKey =
    verifiedTOTP === null
      ? null
      : await encryptTOTPCredential(server, userId, verifiedTOTP.totpCredential)

  const results = await server.database.transaction([
    createSigninMethodLockStep(userId),
    ...createTwoFactorInsertSteps(
      server,
      userId,
      twoFactorMethod,
      verifiedTOTP === null || encryptedTOTPKey === null
        ? null
        : { encryptedTOTPKey, lastUsedTimeStep: verifiedTOTP.timeStep },
      now,
      when
    ),
    ...steps,
    // Another method may have turned it on already. Then nothing in this record changes.
    {
      update: "user",
      where: { id: userId, twoFactorEnabled: false },
      when,
      set: { twoFactorEnabled: true, updatedAt: { max: new Date() } }
    },
    ...createTwoFactorChangeDeletionSteps(userId, null, when)
  ])

  const [, , insertedCount, recoveryCodeCount] = results

  if (insertedCount < 1) {
    throw new ItemNotFoundError()
  }

  return recoveryCodeCount > 0 ? recoveryCodes : null
}
