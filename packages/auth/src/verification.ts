import { sessionTokenCookieNames, type VerifyingAction } from "./action_definitions"
import { endCookie, getServerCookie, getSessionId } from "./cookies"
import { createPasskeyOnlyCondition } from "./account_requirements"
import {
  type Check,
  DatabaseConstraintError,
  type DatabaseRecords,
  type DeleteStep,
  type InsertInput,
  type InsertStep,
  parent,
  type relatedVerificationActions,
  type SilentWriteStep,
  type singletonVerificationActions,
  type Step,
  type StepResults,
  type UpdateStep,
  type Values,
  type Where
} from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { createId, createIdValues, hasDerivedCodeIds, type NewRecordStep } from "./ids"
import type { Server, SharedServer } from "./server"
import { createSigninMethodLockStep } from "./signin_method"
import { addSeconds } from "./time"

type SignupAction = "signup" | "phone_number_signup"

type SigninAction = "email_code_signin" | "phone_code_signin" | "passkey_signin" | "oauth_signin"

export const passwordResetActions = [
  "password_reset",
  "username_password_reset",
  "phone_number_password_reset",
  "username_phone_number_password_reset"
] as const

export type PasswordResetAction = (typeof passwordResetActions)[number]

// How the code of the password reset was sent.
export function getPasswordResetMethod(action: PasswordResetAction): "email_code" | "phone_code" {
  return action === "password_reset" || action === "username_password_reset"
    ? "email_code"
    : "phone_code"
}

// What a signed-in user has to verify their identity for.
export type UserAction =
  | Exclude<VerifyingAction, "application_action">
  | "initial_password_update"
  | "passkey_only_removal"
  | "other_sessions_deletion"
  | "application"

const userActions: Record<VerifyingAction, readonly UserAction[]> = {
  email_address_update: ["email_address_update"],
  phone_number_update: ["phone_number_update"],
  username_update: ["username_update"],
  password_update: ["password_update", "initial_password_update"],
  passkey_registration: ["passkey_registration"],
  passkey_deletion: ["passkey_deletion"],
  passkey_only_update: ["passkey_only_update", "passkey_only_removal"],
  recovery_code_generation: ["recovery_code_generation"],
  session_deletion: ["session_deletion", "other_sessions_deletion"],
  account_deletion: ["account_deletion"],
  oauth_account_connection: ["oauth_account_connection"],
  oauth_account_disconnection: ["oauth_account_disconnection"],
  two_factor_registration: ["two_factor_registration"],
  two_factor_deletion: ["two_factor_deletion"],
  application_action: ["application"]
}

type RelatedAction = (typeof relatedVerificationActions)[number]
type SingletonAction = (typeof singletonVerificationActions)[number]

type CodeOwnerAction =
  | "identity_verification"
  | "two_factor_verification"
  | "two_factor_registration"

export type VerificationAction =
  | SignupAction
  | SigninAction
  | PasswordResetAction
  | "account_recovery"
  | "remembered_device"
  | UserAction
  | RelatedAction

const verificationDurationSeconds = 60 * 60

export function createVerificationTimes(
  createdAt: Date
): Pick<DatabaseRecords["verification"], "createdAt" | "updatedAt" | "expiresAt"> {
  return {
    createdAt,
    updatedAt: createdAt,
    expiresAt: addSeconds(createdAt, verificationDurationSeconds)
  }
}

export function getUserActions(verifyingAction: VerifyingAction): readonly UserAction[] {
  return userActions[verifyingAction]
}

export function isVerifyingAction(action: string): action is VerifyingAction {
  return Object.hasOwn(userActions, action)
}

export const anyUserActions: readonly UserAction[] = Object.values(userActions).flat()

type CascadingDeletionStep = Omit<DeleteStep<"verification">, "result" | "cleanup"> & {
  delete: "verification"
  cascade: true
  cleanup?: never
  result?: never
}

// Runs when something the user can verify their identity with changes or is removed. Whoever had the
// old one could have used it for these. Unverified ones end too, because a check of the old one can
// finish at the same moment.
export function createUserActionsDeletionStep(
  userId: string,
  // Stays when a later step still has to read it.
  currentId: string | null,
  when: Check[]
): CascadingDeletionStep {
  return createVerificationDeletionStep(
    {
      userId,
      action: { in: anyUserActions },
      ...(currentId !== null && { id: { not: currentId } })
    },
    when
  )
}

// What the sessions started, and what was started to end them.
export function createSessionVerificationsCondition(sessionIds: string[]): Where<"verification"> {
  return {
    or: [
      { sessionId: { in: sessionIds } },
      { action: "session_deletion", targetId: { in: sessionIds } }
    ]
  }
}

export interface UserVerification {
  action: UserAction
  sessionId: string
  secretHash: Uint8Array
  // Has to belong to the same user.
  target?: { table: "passkey" | "oauthAccount" | "session"; id: string } | null
  // Something else the change is about, which has no record to point to.
  identifier?: string
  // Has to pass for the session when the record is inserted.
  check?: Check
  createdAt: Date
}

// Inserts nothing if the session is gone or the check doesn't pass.
export function createUserVerificationInsertStep({
  action,
  sessionId,
  secretHash,
  target = null,
  identifier,
  check,
  createdAt
}: UserVerification): NewRecordStep<"verification"> {
  return {
    insert: "verification",
    from: { table: "session", where: { id: sessionId } },
    values: {
      action,
      targetId: target?.id ?? null,
      userId: parent("userId"),
      sessionId: sessionId,
      secretHash,
      ...(identifier !== undefined && { identifier }),
      ...createVerificationTimes(createdAt)
    },
    when: [
      ...(target === null
        ? []
        : [{ exists: target.table, where: { id: target.id, userId: parent("userId") } }]),
      ...(check === undefined ? [] : [check])
    ]
  }
}

// Changes nothing. See createVerificationUserLockStep.
export function createSessionUserLockStep(sessionId: string): UpdateStep<"user"> {
  return {
    update: "user",
    from: { table: "session", where: { id: sessionId } },
    where: { id: parent("userId") },
    set: {}
  }
}

// For a code sent to the user's address or number, which can be another one by now.
export async function insertUserCodeVerification(
  server: Server,
  userId: string,
  contact: Pick<Where<"user", never>, "emailAddress" | "phoneNumber">,
  values: Values<"verification">
): Promise<string> {
  let id

  try {
    ;[, id] = await server.database.transaction([
      createSigninMethodLockStep(userId),
      {
        insert: "verification",
        from: {
          table: "user",
          where: { id: userId, ...contact, ...createPasskeyOnlyCondition(server, false) }
        },
        values: { ...values, ...createIdValues(createId(server, "verification")), userId },
        result: "id"
      }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (id === null) {
    throw new ItemNotFoundError()
  }

  return id
}

// Also deletes everything that belongs to them.
export function createVerificationDeletionStep(
  where: Where<"verification">,
  when: Check[] = []
): CascadingDeletionStep {
  return { delete: "verification", where, when, cascade: true }
}

// A request can still extend a session that expired while it ran. After this long none is left, and
// everything the session started has expired too.
const sessionCleanupDelaySeconds = 2 * verificationDurationSeconds

// For records of many users at once, which can't all be locked. The next cleanup finds the ones that
// another request is using. Whatever belongs to a verification expires with it.
export function createCleanupSteps(
  allowRememberDevice: boolean,
  now: Date,
  sessionMaxAge: number | null = null
): SilentWriteStep[] {
  const sessionExpiredBefore = addSeconds(now, -sessionCleanupDelaySeconds)

  return [
    {
      delete: "verification",
      // Turning allowRememberDevice off and on again shouldn't bring them back.
      where: allowRememberDevice
        ? { expiresAt: { lte: now } }
        : { or: [{ expiresAt: { lte: now } }, { action: "remembered_device" }] },
      cleanup: true
    },
    // Deleting a session also deletes its verifications, and would wait for the ones left out above.
    {
      delete: "session",
      where:
        sessionMaxAge === null
          ? { expiresAt: { lte: sessionExpiredBefore } }
          : {
              or: [
                { expiresAt: { lte: sessionExpiredBefore } },
                { createdAt: { lte: addSeconds(sessionExpiredBefore, -sessionMaxAge) } }
              ]
            },
      when: [{ missing: "verification", where: { sessionId: parent("id") } }],
      cleanup: true
    }
  ]
}

// Runs first when several records of a user change or end. Ending unfinished changes does the same,
// and on Postgres each could otherwise have rows that the other one waits for. Does nothing without
// a user.
export function createVerificationUserLockStep(id: string): UpdateStep<"user"> {
  return {
    update: "user",
    from: { table: "verification", where: { id } },
    where: { id: parent("userId") },
    set: {}
  }
}

export async function deleteVerification(
  server: Server,
  id: string,
  actions: readonly VerificationAction[]
): Promise<void> {
  const [, count] = await server.database.transaction([
    createVerificationUserLockStep(id),
    { ...createVerificationDeletionStep({ id, action: { in: actions } }), result: "count" }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteUserVerification(
  server: Server,
  id: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  await deleteVerification(server, id, userActions[verifyingAction])
}

// A password update can use any identity check, but removal requires the current password.
// Record the proof on the update itself before deleting its identity check.
export function verifiedIdentityValues(
  action: VerifyingAction,
  passwordVerified: boolean
): { identityVerified: true; identifier?: string; updatedAt: { max: Date } } {
  return {
    identityVerified: true,
    updatedAt: { max: new Date() },
    ...(action === "password_update" && passwordVerified && { identifier: "password" })
  }
}

// For when the user verified their identity without the identity verification session.
export async function setUserIdentityVerified(
  server: Server,
  id: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  const cookieName = sessionTokenCookieNames.identityVerificationSessionToken
  const identityVerificationSessionId = getSessionId(getServerCookie(server, cookieName))

  const [, count, identityVerificationCount = 0] = await server.database.transaction([
    createVerificationUserLockStep(id),
    {
      update: "verification",
      where: { id, action: { in: userActions[verifyingAction] } },
      set: verifiedIdentityValues(verifyingAction, true),
      result: "count"
    },
    // The cookie can belong to another change's identity check.
    ...(server.identityVerification && identityVerificationSessionId !== null
      ? [
          {
            count: "verification" as const,
            where: {
              id: identityVerificationSessionId,
              targetId: id,
              action: "identity_verification" as const
            }
          }
        ]
      : []),
    // Even then, a request that's still running could use this change's own check.
    ...(server.identityVerification
      ? [createVerificationDeletionStep({ targetId: id, action: "identity_verification" })]
      : [])
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  // Nothing else can use this cookie while passwords are the only method.
  if (!server.identityVerification || identityVerificationCount > 0) {
    endCookie(server, cookieName)
  }
}

// On Postgres, ending the owner at the same moment would otherwise miss the new row.
export async function insertRelatedVerification(
  server: Server,
  ownerId: string,
  step: InsertStep<"verification">
): Promise<void> {
  const [, count] = await replaceSingletonVerifications(server, [
    createVerificationUserLockStep(ownerId),
    { ...step, result: "count" }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

// Runs steps that can replace a code. By default, a new one has the same ID as the last. One from while the
// app chose the IDs has another, and the index that came with the option refuses a second code. Then this
// replaces that one. It costs nothing without such a code.
export async function replaceSingletonVerifications<const S extends readonly Step[]>(
  server: SharedServer,
  steps: S
): Promise<StepResults<S>> {
  try {
    return await server.database.transaction(steps)
  } catch (error) {
    if (!(error instanceof DatabaseConstraintError) || !hasDerivedCodeIds(server.ids)) {
      throw error
    }

    const replacing = steps.map((step) =>
      "insert" in step && step.insert === "verification" && step.onConflict !== undefined
        ? { ...step, conflictFields: singletonConflictFields }
        : step
    )

    try {
      return await server.database.transaction(replacing as unknown as S)
    } catch {
      // It was something else, and there may be no such index.
      throw error
    }
  }
}

const singletonConflictFields = ["targetId", "action"] as const

// What everything that belongs to a verification has in common with it. The step that inserts it is
// `from` that verification.
export function createRelatedVerificationValues(action: RelatedAction): Values<"verification"> {
  return {
    action,
    targetId: parent("id"),
    userId: parent("userId"),
    sessionId: parent("sessionId"),
    expiresAt: parent("expiresAt")
  }
}

// Only one can belong to a verification, so a new one replaces it.
export function createSingletonVerificationInput(
  server: SharedServer,
  // Null when it's inserted in the same transaction and has no ID yet.
  ownerId: string | null,
  action: SingletonAction,
  values: Values<"verification">,
  set: NonNullable<InsertInput<"verification">["onConflict"]>[number]["set"]
): Pick<InsertInput<"verification">, "values" | "onConflict" | "conflictFields"> {
  // No other ID ends like that, and the condition keeps every other record safe if one ever does.
  const isDerived = hasDerivedCodeIds(server.ids)
  const id = isDerived ? `${ownerId!}_${action}` : createId(server, "verification")

  return {
    values: { ...createIdValues(id), ...createRelatedVerificationValues(action), ...values },
    onConflict: [{ ...(isDerived && { where: { targetId: ownerId!, action } }), set }],
    ...(!isDerived && { conflictFields: singletonConflictFields })
  }
}

export interface NewVerification {
  id: string | null
  // Finds it when it has no ID yet. Never matches another one.
  where: Where<"verification", never>
}

// Emailed and texted codes are independent, so each has its own record. A new one replaces it.
export function createCodeInsertStep(
  server: SharedServer,
  ownerId: string,
  owner: CodeOwnerAction,
  type: "email_code" | "phone_code",
  codeHash: Uint8Array,
  codeSalt: Uint8Array,
  // The user's address or number has to be this one. The code is sent to the one that was read
  // before, and by now it can be another one.
  contact: Pick<Where<"user">, "emailAddress" | "phoneNumber">,
  ownerCondition: Where<"verification", never> = {}
): InsertStep<"verification"> {
  const now = new Date()
  const code = { codeHash, codeSalt, createdAt: now, updatedAt: now }

  return {
    insert: "verification",
    from: { table: "verification", where: { ...ownerCondition, id: ownerId, action: owner } },
    ...createSingletonVerificationInput(server, ownerId, `${owner}_${type}`, code, code),
    when: [{ exists: "user", where: { id: parent("userId"), ...contact } }]
  }
}

interface CodeInclude {
  table: "verification"
  where: Where<"verification">
  select: readonly ["codeHash", "codeSalt", "createdAt"]
}

// The fields only exist for the codes an app has.
export function createCodeIncludes(
  owner: CodeOwnerAction,
  emailCode: boolean,
  phoneCode: boolean
): { emailCode?: CodeInclude; phoneCode?: CodeInclude } {
  const createInclude = (type: "email_code" | "phone_code"): CodeInclude => ({
    table: "verification",
    where: { targetId: parent("id"), action: `${owner}_${type}` },
    select: ["codeHash", "codeSalt", "createdAt"]
  })

  return {
    ...(emailCode && { emailCode: createInclude("email_code") }),
    ...(phoneCode && { phoneCode: createInclude("phone_code") })
  }
}

export function createPhoneNumberVerificationCodeInsertStep(
  server: SharedServer,
  { id: ownerId, where }: NewVerification,
  owner: "phone_number_signup" | "phone_number_update",
  codeHash: Uint8Array,
  codeSalt: Uint8Array,
  createdAt: Date,
  ownerCondition: Where<"verification", never> = {},
  when: Check[] = []
): InsertStep<"verification"> {
  const code = { codeHash, codeSalt, createdAt, updatedAt: createdAt }

  return {
    insert: "verification",
    from: { table: "verification", where: { ...ownerCondition, ...where, action: owner } },
    ...createSingletonVerificationInput(
      server,
      ownerId,
      "phone_number_verification_code",
      code,
      code
    ),
    when
  }
}

// Sending another code while one is being checked makes the first one useless.
export function createPhoneNumberVerificationCodeCheck(
  ownerId: string,
  codeHash: Uint8Array
): Check {
  return {
    exists: "verification",
    where: { targetId: ownerId, action: "phone_number_verification_code", codeHash }
  }
}

// The second step of a password reset is verified separately from the first.
export function createPasswordResetTwoFactorInsertStep(
  server: SharedServer,
  passwordResetSessionId: string,
  condition: Where<"verification", never>,
  when: Check[]
): InsertStep<"verification"> {
  const now = new Date()

  return {
    insert: "verification",
    from: {
      table: "verification",
      where: { ...condition, id: passwordResetSessionId, action: { in: passwordResetActions } }
    },
    ...createSingletonVerificationInput(
      server,
      passwordResetSessionId,
      "password_reset_two_factor",
      { identityVerified: true, createdAt: now, updatedAt: now },
      { identityVerified: true }
    ),
    when
  }
}

export function createTwoFactorVerifiedCondition(
  passwordResetSessionId: string
): Where<"verification"> {
  return {
    targetId: passwordResetSessionId,
    action: "password_reset_two_factor",
    identityVerified: true
  }
}
