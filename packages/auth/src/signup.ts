import { sessionTokenCookieNames } from "./action_definitions"
import { type Session, createSessionInsertInput, generateSession } from "./session"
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
import { createId, createIdResult, createIdValues, insertRecord } from "./ids"
import { generateItemId } from "./random"
import type { ActionServer, Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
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
  deleteVerification,
  replaceSingletonVerifications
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
  // Null when the database makes the user IDs. Then there is none before the end of the sign-up.
  targetUserId: string | null
  // Passkeys are made with it before there is a user. The user ID, if that is known by now.
  webauthnUserHandle: string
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

export async function createSignupSession(
  server: Server,
  emailAddress: string
): Promise<{
  signupSession: SignupSession & { emailAddress: string }
  signupSessionSecret: Uint8Array
  emailAddressVerificationCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)
  const targetUserId = createId(server, "user")

  const emailAddressVerificationCode = generateEmailAddressVerificationCode()
  const emailAddressVerificationCodeSalt = generateHashingSalt()

  const emailAddressVerificationCodeHash = await hashEmailCode(
    server,
    emailAddressVerificationCode,
    emailAddressVerificationCodeSalt
  )

  const passkeyRegistrationChallenge = server.authMethods.passkey ? generateChallenge() : null

  const signupSession = {
    secretHash,
    targetUserId,
    webauthnUserHandle: targetUserId ?? generateItemId(),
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

  let id

  try {
    id = await insertRecord(server, "verification", {
      values: {
        action: "signup",
        targetId: signupSession.webauthnUserHandle,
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

  return {
    signupSession: { ...signupSession, id: id! },
    signupSessionSecret: secret,
    emailAddressVerificationCode
  }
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

  const id = createId(server, "verification")
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)
  const targetUserId = createId(server, "user")

  const phoneNumberVerificationCode = generatePhoneCode()
  const phoneNumberVerificationCodeSalt = generateHashingSalt()

  const phoneNumberVerificationCodeHash = await hashPhoneCode(
    server,
    phoneNumberVerificationCode,
    phoneNumberVerificationCodeSalt
  )

  const passkeyRegistrationChallenge = server.authMethods.passkey ? generateChallenge() : null

  const signupSession = {
    secretHash,
    targetUserId,
    webauthnUserHandle: targetUserId ?? generateItemId(),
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

  let insertedId

  try {
    ;[insertedId] = await server.database.transaction([
      {
        insert: "verification",
        values: {
          ...createIdValues(id),
          action: "phone_number_signup",
          targetId: signupSession.webauthnUserHandle,
          secretHash: signupSession.secretHash,
          identifier: signupSession.phoneNumber,
          ...(server.authMethods.passkey && {
            passkeyVerificationChallenge: signupSession.passkeyRegistrationChallenge
          }),
          createdAt: toUnixSeconds(signupSession.createdAt),
          expiresAt: toUnixSeconds(createVerificationExpiration(signupSession.createdAt))
        },
        ...createIdResult(id)
      },
      createPhoneNumberVerificationCodeInsertStep(
        server,
        {
          id,
          where: id === null ? { targetId: signupSession.webauthnUserHandle, secretHash } : { id }
        },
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

  return {
    signupSession: { ...signupSession, id: id ?? insertedId! },
    signupSessionSecret: secret,
    phoneNumberVerificationCode
  }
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
      ...(server.phoneNumber && {
        phoneCode: {
          table: "verification",
          where: { targetId: parent("id"), action: "phone_number_verification_code" },
          select: ["codeHash", "codeSalt", "createdAt"]
        }
      })
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const { phoneCode = null } = record
  const phoneNumberSignup = record.action === "phone_number_signup"
  const verified = record.identityVerified

  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: record.secretHash!,
    targetUserId: server.ids.user.generate === null ? null : record.targetId,
    webauthnUserHandle: record.targetId!,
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
  return await validateFlowSessionToken(server, signupSessionToken, {
    getSession: getSignupSession,
    invalidTokenError: InvalidSignupSessionTokenError,
    label: "signup session"
  })
}

export async function validateActionSignupSession(
  server: ActionServer,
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

    logActionInternalError(server, `failed to validate signup session token: ${String(error)}`)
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

  const [count] = await replaceSingletonVerifications(server, [
    {
      ...createPhoneNumberVerificationCodeInsertStep(
        server,
        { id: signupSessionId, where: { id: signupSessionId } },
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

interface SignupUser extends Omit<User, "id"> {
  // Null until the database has made it.
  id: string | null
}

function createSignupUser(
  { targetUserId, emailAddress, phoneNumber }: SignupSession,
  passwordHash: Uint8Array | null,
  passwordSalt: Uint8Array | null,
  now: Date
): SignupUser {
  return {
    id: targetUserId,
    emailAddress,
    phoneNumber,
    username: null,
    displayUsername: null,
    name: null,
    picture: null,
    passwordHash,
    passwordSalt,
    passkeyOnly: false,
    twoFactorEnabled: false,
    createdAt: now,
    updatedAt: now
  }
}

// The user gets the email address or phone number that was verified.
function createSignupUserInsertStep(
  server: Server,
  signupSession: SignupSession,
  user: SignupUser
): InsertStep<"user"> & { result: "id" } {
  const { emailAddress, phoneNumber } = signupSession

  return {
    insert: "user",
    from: {
      table: "verification",
      where: {
        ...createSignupSessionCondition(server, signupSession, user.createdAt),
        ...createVerifiedSignupCondition(server, signupSession)
      }
    },
    values: {
      ...createIdValues(user.id),
      ...(server.emailAddressColumn && { emailAddress }),
      ...(server.phoneNumber && { phoneNumber }),
      ...(server.authMethods.password && {
        passwordHash: user.passwordHash,
        passwordSalt: user.passwordSalt
      }),
      createdAt: toUnixSeconds(user.createdAt),
      updatedAt: toUnixSeconds(user.updatedAt)
    },
    result: "id"
  }
}

function createVerifiedSignupCondition(
  server: Server,
  { passkeyWebauthnCredentialId }: SignupSession
): Where<"verification", never> {
  return {
    identityVerified: true,
    ...(server.authMethods.passkey && { webauthnCredentialId: passkeyWebauthnCredentialId })
  }
}

// Without a user ID, only the address or number finds the user, and someone else can have that
// already. The later steps then have to depend on everything that the first one does.
function createSignupSessionCondition(
  server: Server,
  signupSession: SignupSession,
  now: Date
): Where<"verification", never> {
  const { id, secretHash, targetUserId, webauthnUserHandle, emailAddress, phoneNumber } =
    signupSession

  return {
    id,
    action: emailAddress === null ? "phone_number_signup" : "signup",
    targetId: webauthnUserHandle,
    identifier: emailAddress ?? phoneNumber,
    ...(targetUserId === null && {
      secretHash,
      expiresAt: { gt: toUnixSeconds(now) },
      ...createVerifiedSignupCondition(server, signupSession)
    })
  }
}

function createSignupUserCondition({
  id,
  emailAddress,
  phoneNumber
}: SignupUser): Where<"user", never> {
  return id !== null ? { id } : emailAddress !== null ? { emailAddress } : { phoneNumber }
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

  const signup = { ...signupSession, passkeyWebauthnCredentialId: null }
  const user = createSignupUser(signup, userPasswordHash, userPasswordSalt, now)
  const { session, sessionSecret } = generateSession(server, user.id, now)
  const userCondition = createSignupUserCondition(user)
  const signupCondition = createSignupSessionCondition(server, signup, now)
  const when: Check[] = [{ exists: "verification", where: signupCondition }]

  let userId
  let sessionId

  try {
    ;[userId, sessionId] = await server.database.transaction([
      createSignupUserInsertStep(server, signup, user),
      {
        insert: "session",
        ...createSessionInsertInput(server, session, when, userCondition),
        ...createIdResult(session.id)
      },
      createVerificationDeletionStep(signupCondition, [{ exists: "user", where: userCondition }])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup: ${String(error)}`)
  }

  if (userId === null || sessionId === null) {
    throw new ItemNotFoundError()
  }

  return {
    user: { ...user, id: userId },
    session: { ...session, id: session.id ?? sessionId!, userId },
    sessionSecret
  }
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
    webauthnUserHandle,
    passkeyWebauthnCredentialId: webauthnCredentialId,
    passkeyCOSEPublicKey: cosePublicKey,
    passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId
  } = signupSession

  if (webauthnCredentialId === null || cosePublicKey === null || webauthnAuthenticatorId === null) {
    throw new ItemNotFoundError()
  }

  const now = getCurrentTimeSecondPrecision()

  const user = createSignupUser(signupSession, null, null, now)

  const newPasskeyId = createId(server, "passkey")

  const passkey = {
    webauthnCredentialId,
    cosePublicKey,
    webauthnAuthenticatorId,
    name: passkeyName
  }

  const { session, sessionSecret } = generateSession(server, user.id, now)
  const userCondition = createSignupUserCondition(user)
  const signupCondition = createSignupSessionCondition(server, signupSession, now)
  const when: Check[] = [{ exists: "verification", where: signupCondition }]

  let userId
  let passkeyId
  let sessionId

  try {
    ;[userId, passkeyId, sessionId] = await server.database.transaction([
      createSignupUserInsertStep(server, signupSession, user),
      {
        insert: "passkey",
        from: { table: "user", where: userCondition },
        values: {
          ...passkey,
          ...createIdValues(newPasskeyId),
          userId: user.id ?? parent("id"),
          ...(server.webauthnUserHandles && { webauthnUserHandle }),
          createdAt: toUnixSeconds(now)
        },
        when,
        ...createIdResult(newPasskeyId)
      },
      {
        insert: "session",
        ...createSessionInsertInput(server, session, when, userCondition),
        ...createIdResult(session.id)
      },
      createVerificationDeletionStep(signupCondition, [{ exists: "user", where: userCondition }])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup with passkey registration: ${String(error)}`)
  }

  if (userId === null || passkeyId === null || sessionId === null) {
    throw new ItemNotFoundError()
  }

  return {
    user: { ...user, id: userId },
    passkey: {
      ...passkey,
      id: newPasskeyId ?? passkeyId!,
      userId,
      webauthnUserHandle,
      createdAt: now
    },
    session: { ...session, id: session.id ?? sessionId!, userId },
    sessionSecret
  }
}

export async function deleteSignupSession(server: Server, signupSessionId: string): Promise<void> {
  await deleteVerification(server, signupSessionId, ["signup", "phone_number_signup"])
}
