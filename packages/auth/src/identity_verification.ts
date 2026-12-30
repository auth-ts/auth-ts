import { type Session, validateActionSession } from "./session"
import { logActionInternalError } from "./logging"
import { sessionTokenCookieNames, type VerifyingAction } from "./action_definitions"
import {
  type Check,
  DatabaseConstraintError,
  parent,
  type SilentWriteStep
} from "./database_adapter"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { EmailAddressNotSetError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { createId, createIdResult, createIdValues, type NewRecordStep } from "./ids"
import type { ActionServer, Server, SharedServer } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { getUserAvailableTwoFactorMethods } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import { getUser, type User, verifyUserPassword } from "./user"
import {
  createCodeIncludes,
  createCodeInsertStep,
  createRelatedVerificationValues,
  createSessionUserLockStep,
  createSingletonVerificationInput,
  createVerificationDeletionStep,
  createVerificationUserLockStep,
  getUserActions,
  insertRelatedVerification,
  type NewVerification,
  replaceSingletonVerifications,
  verifiedIdentityValues
} from "./verification"
import { createSignCountCondition } from "./webauthn"
import { generateChallenge } from "./webauthn/parse"

export interface IdentityVerificationSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  verifyingAction: VerifyingAction
  verifyingActionId: string
  // Null if passkeys were off when it started. Then only a new session can be verified with one.
  passkeyVerificationChallenge: Uint8Array | null
  // Users with two-step verification still need their second step.
  userPasswordVerified: boolean
  // What they can use for it, apart from a recovery code. Empty while two-step verification is off, and
  // when only a passkey works.
  twoFactorMethods: TwoFactorMethod[]
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  phoneCodeCreatedAt: Date | null
  createdAt: Date
}

export const identityVerificationSessionVerifyingActionEmailAddressUpdate = "email_address_update"
export const identityVerificationSessionVerifyingActionPhoneNumberUpdate = "phone_number_update"
export const identityVerificationSessionVerifyingActionPasskeyRegistration = "passkey_registration"
export const identityVerificationSessionVerifyingActionPasskeyDeletion = "passkey_deletion"
export const identityVerificationSessionVerifyingActionSessionDeletion = "session_deletion"
export const identityVerificationSessionVerifyingActionAccountDeletion = "account_deletion"
export const identityVerificationSessionVerifyingActionOAuthAccountConnection =
  "oauth_account_connection"
export const identityVerificationSessionVerifyingActionOAuthAccountDisconnection =
  "oauth_account_disconnection"
export const identityVerificationSessionVerifyingActionApplicationAction = "application_action"

export const identityVerificationSessionVerifyingActionUsernameUpdate = "username_update"
export const identityVerificationSessionVerifyingActionPasswordUpdate = "password_update"
export const identityVerificationSessionVerifyingActionPasskeyOnlyUpdate = "passkey_only_update"
export const identityVerificationSessionVerifyingActionRecoveryCodeGeneration =
  "recovery_code_generation"
export const identityVerificationSessionVerifyingActionTwoFactorRegistration =
  "two_factor_registration"
export const identityVerificationSessionVerifyingActionTwoFactorDeletion = "two_factor_deletion"

export type IdentityVerificationMethod =
  | "password"
  | "passkey"
  | "email_code"
  | "phone_code"
  | "oauth"
  | "totp"
  | "recovery_code"

// Returns null when the method can verify the user for the action.
export function getIdentityVerificationMethodErrorCode(
  user: User,
  verifyingAction: VerifyingAction,
  method: IdentityVerificationMethod,
  // Only the methods that can be a second step need it.
  identityVerificationSession: IdentityVerificationSession | null = null
): "passkey_required" | "two_factor_required" | null {
  if (method === "passkey") {
    return null
  }

  if (
    user.passkeyOnly ||
    verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate
  ) {
    return "passkey_required"
  }

  if (!user.twoFactorEnabled) {
    return method === "totp" || method === "recovery_code" ? "two_factor_required" : null
  }

  if (identityVerificationSession === null || !identityVerificationSession.userPasswordVerified) {
    return "two_factor_required"
  }

  const { twoFactorMethods } = identityVerificationSession

  return method === "recovery_code" || twoFactorMethods.some((name) => name === method)
    ? null
    : "two_factor_required"
}

// Returns null when the password is right. Changing the password has its own check, because the error
// codes are different.
export async function verifyActionUserPassword(
  server: ActionServer,
  userId: string,
  verifyingAction: VerifyingAction,
  password: string
): Promise<
  | "conflict"
  | "unexpected_error"
  | "passkey_required"
  | "two_factor_required"
  | "rate_limited"
  | "incorrect_password"
  | null
> {
  let user

  try {
    user = await getUser(server, userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return "conflict"
    }

    logActionInternalError(server, `failed to get user: ${String(error)}`)
    return "unexpected_error"
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(user, verifyingAction, "password")

  if (methodErrorCode !== null) {
    return methodErrorCode
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return "rate_limited"
  }

  return (await verifyUserPassword(server, user, password)) ? null : "incorrect_password"
}

interface NewUserChange {
  verifyingAction: VerifyingAction
  // Has the hash of a new secret, but no ID.
  insertStep: NewRecordStep<"verification">
  // These run before the change is inserted.
  steps?: SilentWriteStep[]
}

interface InsertedUserChange<T extends boolean> {
  id: string
  identityVerificationSessionId: T extends true ? string : string | null
  identityVerificationSessionSecret: Uint8Array
}

// Inserts a change to the account of a signed-in user, together with its identity check. A change that
// ends the unfinished ones locks the user too. On Postgres it could otherwise miss one that is being
// started.
export async function insertUserChange<const T extends boolean>(
  server: Server,
  sessionId: string,
  { verifyingAction, insertStep, steps = [] }: NewUserChange,
  // Without the check, there is no session for it.
  checkIdentity: T
): Promise<InsertedUserChange<T>> {
  const changeId = createId(server, "verification")
  const secretHash = insertStep.values.secretHash as Uint8Array

  const change: NewVerification = {
    id: changeId,
    where: changeId === null ? { sessionId, secretHash } : { id: changeId }
  }

  const identityVerificationSessionId = checkIdentity ? createId(server, "verification") : null
  const identityVerificationSessionSecret = generateSessionSecret()

  let results

  try {
    results = await server.database.transaction([
      createSessionUserLockStep(sessionId),
      ...steps,
      {
        ...insertStep,
        values: { ...createIdValues(change.id), ...insertStep.values },
        result: "id"
      },
      ...(checkIdentity
        ? [
            {
              ...createIdentityVerificationSessionInsertStep(
                server,
                change,
                verifyingAction,
                identityVerificationSessionId,
                identityVerificationSessionSecret
              ),
              ...createIdResult(identityVerificationSessionId)
            }
          ]
        : [])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  const [id = null, insertedId] = results.slice(steps.length + 1) as (string | null | undefined)[]

  if (id === null) {
    throw new ItemNotFoundError()
  }

  const checkId = checkIdentity ? (identityVerificationSessionId ?? insertedId!) : null

  return {
    id,
    identityVerificationSessionId: checkId as T extends true ? string : string | null,
    identityVerificationSessionSecret
  }
}

// Belongs to the change that was inserted before it, and ends with it.
function createIdentityVerificationSessionInsertStep(
  server: Server,
  change: NewVerification,
  verifyingAction: VerifyingAction,
  id: string | null,
  secret: Uint8Array
): NewRecordStep<"verification"> {
  return {
    insert: "verification",
    from: { table: "verification", where: change.where },
    values: {
      ...createIdValues(id),
      ...createRelatedVerificationValues("identity_verification"),
      secretHash: hashSessionSecret(secret),
      identifier: verifyingAction,
      ...(server.authMethods.passkey && {
        passkeyVerificationChallenge: server.enabledAuthMethods.passkey ? generateChallenge() : null
      }),
      createdAt: parent("createdAt"),
      updatedAt: parent("createdAt")
    }
  }
}

export async function getIdentityVerificationSession(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: identityVerificationSessionId,
      action: "identity_verification",
      expiresAt: { gt: new Date() }
    },
    select: [
      "userId",
      "sessionId",
      "secretHash",
      "identifier",
      "targetId",
      "createdAt",
      ...(server.authMethods.passkey ? (["passkeyVerificationChallenge"] as const) : [])
    ],
    include: {
      ...createCodeIncludes("identity_verification", server.emailAddress, server.phoneNumber),
      userPassword: {
        table: "verification",
        where: {
          targetId: parent("id"),
          action: "identity_verification_user_password",
          identityVerified: true
        },
        select: ["id"]
      },
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: [
          "id",
          ...(server.twoFactor ? (["twoFactorEnabled"] as const) : []),
          ...(server.passkeyOnlyTables ? (["passkeyOnly"] as const) : [])
        ]
      }
    }
  })

  if (record === null || record.user === null) {
    throw new ItemNotFoundError()
  }

  const { user, emailCode = null, phoneCode = null } = record
  const verifyingAction = record.identifier as VerifyingAction

  const passkeyRequired =
    user.passkeyOnly === true ||
    verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate

  const identityVerificationSession: IdentityVerificationSession = {
    id: identityVerificationSessionId,
    sessionId: record.sessionId!,
    secretHash: record.secretHash!,
    verifyingAction,
    verifyingActionId: record.targetId!,
    passkeyVerificationChallenge: record.passkeyVerificationChallenge ?? null,
    userPasswordVerified: record.userPassword !== null,
    twoFactorMethods:
      user.twoFactorEnabled && !passkeyRequired
        ? await getUserAvailableTwoFactorMethods(server, user.id)
        : [],
    emailCodeHash: emailCode?.codeHash ?? null,
    emailCodeSalt: emailCode?.codeSalt ?? null,
    phoneCodeHash: phoneCode?.codeHash ?? null,
    phoneCodeSalt: phoneCode?.codeSalt ?? null,
    phoneCodeCreatedAt: phoneCode?.createdAt ?? null,
    createdAt: record.createdAt
  }

  return identityVerificationSession
}

export async function getIdentityVerificationSessionUserEmailAddress(
  server: SharedServer,
  identityVerificationSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: identityVerificationSessionId, action: "identity_verification" },
    select: ["id"],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: server.emailAddressColumn ? ["emailAddress"] : []
      }
    }
  })

  const emailAddress = record?.user?.emailAddress ?? null

  if (emailAddress === null) {
    throw new ItemNotFoundError()
  }

  return emailAddress
}

export class InvalidIdentityVerificationSessionTokenError extends Error {
  constructor() {
    super("invalid identity verification session token")
  }
}

export async function validateIdentityVerificationSessionToken(
  server: Server,
  identityVerificationSessionToken: string
): Promise<IdentityVerificationSession> {
  return await validateFlowSessionToken(server, identityVerificationSessionToken, {
    getSession: getIdentityVerificationSession,
    invalidTokenError: InvalidIdentityVerificationSessionTokenError,
    label: "identity verification session"
  })
}

export async function validateActionIdentityVerificationSession(
  server: ActionServer,
  sessionToken: string,
  identityVerificationSessionToken: string
): Promise<
  | { session: Session; identityVerificationSession: IdentityVerificationSession }
  | {
      errorCode:
        | "invalid_session_token"
        | "invalid_identity_verification_session_token"
        | "unexpected_error"
        | "session_mismatch"
    }
> {
  const validated = await validateActionSession(server, sessionToken)

  if ("errorCode" in validated) {
    return validated
  }

  const { session } = validated

  let identityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.sessionId !== session.id) {
    return { errorCode: "session_mismatch" }
  }

  return { session, identityVerificationSession }
}

export const identityVerificationSessionTokenCookieName: string =
  sessionTokenCookieNames.identityVerificationSessionToken

export async function validateRequestIdentityVerificationSessionToken(
  server: Server,
  request: Request
): Promise<{
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionToken: string
}> {
  const identityVerificationSessionToken = getServerCookie(
    server,
    identityVerificationSessionTokenCookieName,
    request
  )

  if (identityVerificationSessionToken === null) {
    throw new InvalidIdentityVerificationSessionTokenError()
  }

  const identityVerificationSession = await validateIdentityVerificationSessionToken(
    server,
    identityVerificationSessionToken
  )

  return { identityVerificationSession, identityVerificationSessionToken }
}

export async function issueIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<{ emailCode: string; userEmailAddress: string }> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  let record

  try {
    ;[, record] = await replaceSingletonVerifications(server, [
      createVerificationUserLockStep(identityVerificationSessionId),
      {
        findOne: "verification",
        where: { id: identityVerificationSessionId, action: "identity_verification" },
        select: ["id"],
        include: {
          user: { table: "user", where: { id: parent("userId") }, select: ["emailAddress"] }
        }
      },
      createCodeInsertStep(
        server,
        identityVerificationSessionId,
        "identity_verification",
        "email_code",
        emailCodeHash,
        emailCodeSalt,
        { emailAddress: { not: null } }
      )
    ])
  } catch (error) {
    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (record === null || record.user === null) {
    throw new ItemNotFoundError()
  }

  const { emailAddress } = record.user

  if (emailAddress === null) {
    throw new EmailAddressNotSetError()
  }

  return { emailCode, userEmailAddress: emailAddress }
}

export async function revokeIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  await revokeIdentityVerificationSessionCode(server, identityVerificationSessionId, "email_code")
}

export async function revokeIdentityVerificationSessionCode(
  server: Server,
  identityVerificationSessionId: string,
  type: "email_code" | "phone_code"
): Promise<void> {
  const [count] = await server.database.transaction([
    {
      count: "verification",
      where: { id: identityVerificationSessionId, action: "identity_verification" }
    },
    {
      delete: "verification",
      where: { targetId: identityVerificationSessionId, action: `identity_verification_${type}` }
    }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setIdentityVerificationSessionUserPasswordAsVerified(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  const now = new Date()

  await insertRelatedVerification(server, identityVerificationSessionId, {
    insert: "verification",
    from: {
      table: "verification",
      where: { id: identityVerificationSessionId, action: "identity_verification" }
    },
    ...createSingletonVerificationInput(
      server,
      identityVerificationSessionId,
      "identity_verification_user_password",
      { identityVerified: true, createdAt: now, updatedAt: now },
      { identityVerified: true }
    )
  })
}

// Only the change it was started for is marked, and it can't be used again.
export async function completeIdentityVerification(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: VerifyingAction,
  when: readonly Check[] = [],
  passwordVerified = false,
  usedPasskey: { id: string; signCount: number } | null = null
): Promise<void> {
  const where = {
    id: identityVerificationSessionId,
    action: "identity_verification",
    identifier: verifyingAction
  }

  const changeVerified: Check = {
    exists: "verification",
    where: { id: parent("targetId"), identityVerified: true }
  }

  const passkey = usedPasskey !== null && {
    id: usedPasskey.id,
    signCount: createSignCountCondition(usedPasskey.signCount)
  }

  let count

  try {
    ;[, count] = await server.database.transaction([
      createVerificationUserLockStep(identityVerificationSessionId),
      {
        update: "verification",
        from: { table: "verification", where },
        where: { id: parent("targetId"), action: { in: getUserActions(verifyingAction) } },
        when: [...when, ...(passkey ? [{ exists: "passkey", where: passkey } as const] : [])],
        set: verifiedIdentityValues(verifyingAction, passwordVerified),
        result: "count"
      },
      // At 0, the check above only passes if the saved one is 0 too, so there is nothing to change.
      ...(passkey && usedPasskey!.signCount !== 0
        ? [
            {
              update: "passkey",
              from: { table: "verification", where },
              where: passkey,
              when: [changeVerified],
              set: { signCount: usedPasskey!.signCount }
            } as const
          ]
        : []),
      createVerificationDeletionStep(where, [changeVerified])
    ])
  } catch (error) {
    throw new Error(
      `failed to complete identity verification for '${verifyingAction}': ${String(error)}`
    )
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}
