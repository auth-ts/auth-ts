import { sessionTokenCookieNames } from "./action_definitions"
import { type Session, createSessionInsertInput, generateSession } from "./session"
import { constantTimeCompare } from "./crypto"
import {
  type Check,
  DatabaseConstraintError,
  parent,
  type Where,
  type InsertStep
} from "./database_adapter"
import { hashEmailCode } from "./email_code"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import type { Passkey } from "./passkey"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { logActionInternalError } from "./logging"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session_token"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import type { User } from "./user"
import {
  checkUserEmailAddressAvailability,
  checkUserPhoneNumberAvailability,
  hashUserPassword
} from "./user"
import {
  createPhoneNumberVerificationCodeCheck,
  createPhoneNumberVerificationCodeInsertStep,
  createVerificationDeletionStep,
  createVerificationExpiration,
  deleteVerification
} from "./verification"
import { generateChallenge } from "./webauthn/parse"

export interface SignupInfo {
  /** Not verified yet when sign-up starts. */
  emailAddress: string | null
  /** Not verified yet when sign-up starts. */
  phoneNumber: string | null
  /** The key in `oauth`, such as `google`. */
  provider: string | null
  providerUserId: string | null
  /** The body has already been read. */
  request: Request
}

export type AllowSignup = boolean | ((info: SignupInfo) => boolean | Promise<boolean>)

export async function isSignupAllowed(
  server: Server,
  {
    emailAddress = null,
    phoneNumber = null,
    provider = null,
    providerUserId = null
  }: Partial<Omit<SignupInfo, "request">>
): Promise<boolean> {
  const { allowSignup, request } = server

  return typeof allowSignup === "function"
    ? await allowSignup({ emailAddress, phoneNumber, provider, providerUserId, request })
    : allowSignup
}

export interface SignupSession {
  id: string
  secretHash: Uint8Array
  targetUserId: string
  // A signup has either an email address or a phone number.
  emailAddress: string | null
  emailAddressVerificationCodeHash: Uint8Array | null
  emailAddressVerificationCodeSalt: Uint8Array | null
  emailAddressVerified: boolean
  phoneNumber: string | null
  phoneNumberVerificationCodeHash: Uint8Array | null
  phoneNumberVerificationCodeSalt: Uint8Array | null
  phoneNumberVerificationCodeCreatedAt: Date | null
  phoneNumberVerified: boolean
  passkeyRegistrationChallenge: Uint8Array | null
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  createdAt: Date
}

function compareSecretAgainstHash(signupSession: SignupSession, secret: Uint8Array): boolean {
  return constantTimeCompare(hashSessionSecret(secret), signupSession.secretHash)
}

export async function createSignupSession(
  server: Server,
  emailAddress: string
): Promise<{
  signupSession: SignupSession & { emailAddress: string }
  signupSessionSecret: Uint8Array
  emailAddressVerificationCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const emailAddressVerificationCode = generateEmailAddressVerificationCode()
  const emailAddressVerificationCodeSalt = generateHashingSalt()

  const emailAddressVerificationCodeHash = await hashEmailCode(
    server,
    emailAddressVerificationCode,
    emailAddressVerificationCodeSalt
  )

  const passkeyRegistrationChallenge = server.authMethods.passkey ? generateChallenge() : null

  const signupSession = {
    id,
    secretHash,
    targetUserId: generateItemId(),
    emailAddress,
    emailAddressVerificationCodeHash,
    emailAddressVerificationCodeSalt,
    emailAddressVerified: false,
    phoneNumber: null,
    phoneNumberVerificationCodeHash: null,
    phoneNumberVerificationCodeSalt: null,
    phoneNumberVerificationCodeCreatedAt: null,
    phoneNumberVerified: false,
    passkeyRegistrationChallenge,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  try {
    await server.database.insert("verification", {
      values: {
        id: signupSession.id,
        action: "signup",
        targetId: signupSession.targetUserId,
        secretHash: signupSession.secretHash,
        identifier: signupSession.emailAddress,
        codeHash: emailAddressVerificationCodeHash,
        codeSalt: emailAddressVerificationCodeSalt,
        ...(server.authMethods.passkey && {
          passkeyVerificationChallenge: signupSession.passkeyRegistrationChallenge
        }),
        createdAt: toUnixSeconds(signupSession.createdAt),
        expiresAt: toUnixSeconds(createVerificationExpiration(signupSession.createdAt))
      }
    })
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { signupSession, signupSessionSecret: secret, emailAddressVerificationCode }
}

export async function createPhoneNumberSignupSession(
  server: Server,
  phoneNumber: string
): Promise<{
  signupSession: SignupSession & { phoneNumber: string }
  signupSessionSecret: Uint8Array
  phoneNumberVerificationCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const phoneNumberVerificationCode = generatePhoneCode()
  const phoneNumberVerificationCodeSalt = generateHashingSalt()

  const phoneNumberVerificationCodeHash = await hashPhoneCode(
    server,
    phoneNumberVerificationCode,
    phoneNumberVerificationCodeSalt
  )

  const passkeyRegistrationChallenge = server.authMethods.passkey ? generateChallenge() : null

  const signupSession = {
    id,
    secretHash,
    targetUserId: generateItemId(),
    emailAddress: null,
    emailAddressVerificationCodeHash: null,
    emailAddressVerificationCodeSalt: null,
    emailAddressVerified: false,
    phoneNumber,
    phoneNumberVerificationCodeHash,
    phoneNumberVerificationCodeSalt,
    phoneNumberVerificationCodeCreatedAt: now,
    phoneNumberVerified: false,
    passkeyRegistrationChallenge,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  try {
    await server.database.transaction([
      {
        insert: "verification",
        values: {
          id: signupSession.id,
          action: "phone_number_signup",
          targetId: signupSession.targetUserId,
          secretHash: signupSession.secretHash,
          identifier: signupSession.phoneNumber,
          ...(server.authMethods.passkey && {
            passkeyVerificationChallenge: signupSession.passkeyRegistrationChallenge
          }),
          createdAt: toUnixSeconds(signupSession.createdAt),
          expiresAt: toUnixSeconds(createVerificationExpiration(signupSession.createdAt))
        }
      },
      createPhoneNumberVerificationCodeInsertStep(
        signupSession.id,
        "phone_number_signup",
        phoneNumberVerificationCodeHash,
        phoneNumberVerificationCodeSalt,
        signupSession.phoneNumberVerificationCodeCreatedAt
      )
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { signupSession, signupSessionSecret: secret, phoneNumberVerificationCode }
}

function getSignupActions(server: Server): ("signup" | "phone_number_signup")[] {
  return [
    ...(server.emailAddress ? (["signup"] as const) : []),
    ...(server.phoneNumber ? (["phone_number_signup"] as const) : [])
  ]
}

export async function getSignupSession(
  server: Server,
  signupSessionId: string
): Promise<SignupSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: signupSessionId,
      action: { in: getSignupActions(server) },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "secretHash",
      "targetId",
      "createdAt",
      "action",
      "identifier",
      "codeHash",
      "codeSalt",
      "identityVerified",
      ...(server.authMethods.passkey
        ? ([
            "passkeyVerificationChallenge",
            "webauthnCredentialId",
            "cosePublicKey",
            "webauthnAuthenticatorId"
          ] as const)
        : [])
    ],
    include: {
      phoneCode: {
        table: "verification",
        where: { targetId: parent("id"), action: "phone_number_verification_code" },
        select: ["codeHash", "codeSalt", "createdAt"]
      }
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const { phoneCode } = record
  const phoneNumberSignup = record.action === "phone_number_signup"
  const verified = record.identityVerified

  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: record.secretHash!,
    targetUserId: record.targetId!,
    emailAddress: phoneNumberSignup ? null : record.identifier,
    emailAddressVerificationCodeHash: record.codeHash,
    emailAddressVerificationCodeSalt: record.codeSalt,
    emailAddressVerified: !phoneNumberSignup && verified,
    phoneNumber: phoneNumberSignup ? record.identifier : null,
    phoneNumberVerificationCodeHash: phoneCode?.codeHash ?? null,
    phoneNumberVerificationCodeSalt: phoneCode?.codeSalt ?? null,
    phoneNumberVerificationCodeCreatedAt:
      phoneCode === null ? null : fromUnixSeconds(phoneCode.createdAt),
    phoneNumberVerified: phoneNumberSignup && verified,
    passkeyRegistrationChallenge: record.passkeyVerificationChallenge ?? null,
    passkeyWebauthnCredentialId: record.webauthnCredentialId ?? null,
    passkeyCOSEPublicKey: record.cosePublicKey ?? null,
    passkeyWebauthnAuthenticatorId: record.webauthnAuthenticatorId ?? null,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return signupSession
}

export class InvalidSignupSessionTokenError extends Error {
  constructor() {
    super("invalid signup session token")
  }
}

export async function validateSignupSessionToken(
  server: Server,
  signupSessionToken: string
): Promise<SignupSession> {
  let signupSessionId: string
  let signupSessionSecret: Uint8Array

  try {
    ;({ sessionId: signupSessionId, sessionSecret: signupSessionSecret } =
      parseSessionToken(signupSessionToken))
  } catch {
    throw new InvalidSignupSessionTokenError()
  }

  let signupSession: SignupSession

  try {
    signupSession = await getSignupSession(server, signupSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidSignupSessionTokenError()
    }

    throw new Error(`failed to get signup session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(signupSession, signupSessionSecret)) {
    throw new InvalidSignupSessionTokenError()
  }

  return signupSession
}

export async function validateActionSignupSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  signupSessionToken: string
): Promise<
  | { signupSession: SignupSession }
  | { errorCode: "invalid_signup_session_token" | "unexpected_error" }
> {
  try {
    return { signupSession: await validateSignupSessionToken(server, signupSessionToken) }
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

export const signupSessionTokenCookieName: string = sessionTokenCookieNames.signupSessionToken

export async function validateRequestSignupSessionToken(
  server: Server,
  request: Request
): Promise<{ signupSession: SignupSession; signupSessionToken: string }> {
  const signupSessionToken = getServerCookie(server, signupSessionTokenCookieName, request)

  // The columns only exist with the option.
  if (signupSessionToken === null || (!server.emailAddress && !server.phoneNumber)) {
    throw new InvalidSignupSessionTokenError()
  }

  const signupSession = await validateSignupSessionToken(server, signupSessionToken)
  return { signupSession, signupSessionToken }
}

export async function replaceSignupSessionEmailAddressVerificationCode(
  server: Server,
  signupSessionId: string
): Promise<string> {
  const emailAddressVerificationCode = generateEmailAddressVerificationCode()
  const emailAddressVerificationCodeSalt = generateHashingSalt()

  const emailAddressVerificationCodeHash = await hashEmailCode(
    server,
    emailAddressVerificationCode,
    emailAddressVerificationCodeSalt
  )

  const count = await server.database.update("verification", {
    where: { id: signupSessionId, action: "signup", identityVerified: false },
    set: {
      codeHash: emailAddressVerificationCodeHash,
      codeSalt: emailAddressVerificationCodeSalt
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return emailAddressVerificationCode
}

export async function setSignupSessionAsEmailAddressVerified(
  server: Server,
  signupSessionId: string,
  emailAddressVerificationCodeHash: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: signupSessionId,
      action: "signup",
      identityVerified: false,
      codeHash: emailAddressVerificationCodeHash
    },
    set: { identityVerified: true }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function replaceSignupSessionPhoneNumberVerificationCode(
  server: Server,
  signupSessionId: string
): Promise<string> {
  const phoneNumberVerificationCode = generatePhoneCode()
  const phoneNumberVerificationCodeSalt = generateHashingSalt()

  const phoneNumberVerificationCodeHash = await hashPhoneCode(
    server,
    phoneNumberVerificationCode,
    phoneNumberVerificationCodeSalt
  )

  const [count] = await server.database.transaction([
    {
      ...createPhoneNumberVerificationCodeInsertStep(
        signupSessionId,
        "phone_number_signup",
        phoneNumberVerificationCodeHash,
        phoneNumberVerificationCodeSalt,
        new Date(),
        { identityVerified: false }
      ),
      result: "count"
    }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return phoneNumberVerificationCode
}

export async function setSignupSessionAsPhoneNumberVerified(
  server: Server,
  signupSessionId: string,
  phoneNumberVerificationCodeHash: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: { id: signupSessionId, action: "phone_number_signup", identityVerified: false },
    when: [
      createPhoneNumberVerificationCodeCheck(signupSessionId, phoneNumberVerificationCodeHash)
    ],
    set: { identityVerified: true }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setSignupSessionPasskeyWebauthnCredential(
  server: Server,
  signupSessionId: string,
  passkeyWebauthnCredentialId: Uint8Array,
  passkeyCOSEPublicKey: Uint8Array,
  passkeyWebauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: signupSessionId,
      action: { in: getSignupActions(server) },
      webauthnCredentialId: null
    },
    set: {
      webauthnCredentialId: passkeyWebauthnCredentialId,
      cosePublicKey: passkeyCOSEPublicKey,
      webauthnAuthenticatorId: passkeyWebauthnAuthenticatorId
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function checkSignupSessionIdentifierAvailability(
  server: Server,
  signupSession: SignupSession
): Promise<boolean> {
  const { emailAddress, phoneNumber } = signupSession

  return (
    (emailAddress === null || (await checkUserEmailAddressAvailability(server, emailAddress))) &&
    (phoneNumber === null || (await checkUserPhoneNumberAvailability(server, phoneNumber)))
  )
}

// The user gets the email address or phone number that was verified.
function createSignupUserInsertStep(
  server: Server,
  signupSession: SignupSession,
  user: User
): InsertStep<"user"> {
  const { emailAddress, phoneNumber, passkeyWebauthnCredentialId } = signupSession

  return {
    insert: "user",
    from: {
      table: "verification",
      where: {
        ...createSignupSessionCondition(signupSession),
        identityVerified: true,
        ...(server.authMethods.passkey && { webauthnCredentialId: passkeyWebauthnCredentialId })
      }
    },
    values: {
      id: user.id,
      ...(server.emailAddressColumn && { emailAddress }),
      ...(server.phoneNumber && { phoneNumber }),
      ...(server.authMethods.password && {
        passwordHash: user.passwordHash,
        passwordSalt: user.passwordSalt
      }),
      createdAt: toUnixSeconds(user.createdAt),
      updatedAt: toUnixSeconds(user.updatedAt)
    }
  }
}

function createSignupSessionCondition({
  id,
  targetUserId,
  emailAddress,
  phoneNumber
}: SignupSession): Where<"verification", never> & { id: string } {
  return {
    id,
    action: emailAddress === null ? "phone_number_signup" : "signup",
    targetId: targetUserId,
    identifier: emailAddress ?? phoneNumber
  }
}

export async function completeSignupWithoutPasskeyRegistration(
  server: Server,
  signupSession: SignupSession,
  userPassword: string | null
): Promise<{ user: User; session: Session; sessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  let userPasswordHash: Uint8Array | null = null
  let userPasswordSalt: Uint8Array | null = null

  if (userPassword !== null) {
    userPasswordSalt = generateHashingSalt()
    userPasswordHash = await hashUserPassword(server, userPassword, userPasswordSalt)
  }

  const user: User = {
    id: signupSession.targetUserId,
    emailAddress: signupSession.emailAddress,
    phoneNumber: signupSession.phoneNumber,
    username: null,
    displayUsername: null,
    name: null,
    picture: null,
    passwordHash: userPasswordHash,
    passwordSalt: userPasswordSalt,
    passkeyOnly: false,
    twoFactorEnabled: false,
    createdAt: now,
    updatedAt: now
  }

  const { session, sessionSecret } = generateSession(server, user.id, now)
  const signupCondition = createSignupSessionCondition(signupSession)
  const when: Check[] = [{ exists: "verification", where: signupCondition }]

  let count

  try {
    ;[count] = await server.database.transaction([
      {
        ...createSignupUserInsertStep(
          server,
          { ...signupSession, passkeyWebauthnCredentialId: null },
          user
        ),
        result: "count"
      },
      { insert: "session", ...createSessionInsertInput(server, session, when) },
      createVerificationDeletionStep(signupCondition, [{ exists: "user", where: { id: user.id } }])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { user, session, sessionSecret }
}

export async function completeSignupWithPasskeyRegistration(
  server: Server,
  signupSession: SignupSession,
  passkeyName: string
): Promise<{
  user: User
  passkey: Passkey
  session: Session
  sessionSecret: Uint8Array
}> {
  const {
    passkeyWebauthnCredentialId: webauthnCredentialId,
    passkeyCOSEPublicKey: cosePublicKey,
    passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId
  } = signupSession

  if (webauthnCredentialId === null || cosePublicKey === null || webauthnAuthenticatorId === null) {
    throw new ItemNotFoundError()
  }

  const now = getCurrentTimeSecondPrecision()

  const user: User = {
    id: signupSession.targetUserId,
    emailAddress: signupSession.emailAddress,
    phoneNumber: signupSession.phoneNumber,
    username: null,
    displayUsername: null,
    name: null,
    picture: null,
    passwordHash: null,
    passwordSalt: null,
    passkeyOnly: false,
    twoFactorEnabled: false,
    createdAt: now,
    updatedAt: now
  }

  const passkey: Passkey = {
    id: generateItemId(),
    userId: user.id,
    webauthnCredentialId,
    cosePublicKey,
    webauthnAuthenticatorId,
    name: passkeyName,
    createdAt: now
  }

  const { session, sessionSecret } = generateSession(server, user.id, now)
  const signupCondition = createSignupSessionCondition(signupSession)
  const when: Check[] = [{ exists: "verification", where: signupCondition }]

  let count

  try {
    ;[count] = await server.database.transaction([
      { ...createSignupUserInsertStep(server, signupSession, user), result: "count" },
      {
        insert: "passkey",
        from: { table: "user", where: { id: user.id } },
        values: { ...passkey, createdAt: toUnixSeconds(now) },
        when
      },
      { insert: "session", ...createSessionInsertInput(server, session, when) },
      createVerificationDeletionStep(signupCondition, [{ exists: "user", where: { id: user.id } }])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup with passkey registration: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { user, passkey, session, sessionSecret }
}

export async function deleteSignupSession(server: Server, signupSessionId: string): Promise<void> {
  await deleteVerification(server, signupSessionId, ["signup", "phone_number_signup"])
}
