import type { VerifyingAction } from "./action_definitions"
import { type DatabaseStatement, isConstraintError } from "./database"
import type { Dialect } from "./database_names"
import { ItemNotFoundError } from "./errors"
import type { Server } from "./server"
import { toUnixSeconds } from "./time"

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
  | "other_auth_sessions_deletion"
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
  auth_session_deletion: ["auth_session_deletion", "other_auth_sessions_deletion"],
  account_deletion: ["account_deletion"],
  oauth_account_connection: ["oauth_account_connection"],
  oauth_account_disconnection: ["oauth_account_disconnection"],
  two_factor_registration: ["two_factor_registration"],
  two_factor_deletion: ["two_factor_deletion"],
  application_action: ["application"]
}

// Their target_id is the verification they belong to.
const relatedActions = [
  "identity_verification",
  "identity_verification_user_password",
  "identity_verification_email_code",
  "identity_verification_phone_code",
  "identity_verification_oauth",
  "phone_number_verification_code",
  "password_reset_two_factor",
  "two_factor_verification",
  "two_factor_verification_email_code",
  "two_factor_verification_phone_code",
  "two_factor_registration_email_code",
  "two_factor_registration_phone_code"
] as const

type RelatedAction = (typeof relatedActions)[number]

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

export function createVerificationExpiration(createdAt: Date): Date {
  return new Date(createdAt.getTime() + verificationDurationSeconds * 1000)
}

export function createActionCondition(actions: readonly VerificationAction[]): string {
  return `verification.action IN (${actions.map((action) => `'${action}'`).join(", ")})`
}

export function createUserActionCondition(verifyingAction: VerifyingAction): string {
  return createActionCondition(userActions[verifyingAction])
}

export const anyUserActionCondition: string = createActionCondition(
  Object.values(userActions).flat()
)

// Runs when something the user can verify their identity with changes or is removed. Whoever had the
// old one could have used it for these. Unverified ones end too, because a check of the old one can
// finish at the same moment.
export function createUserActionsDeletionStatement(
  userId: string,
  // Stays when a later statement still has to read it.
  currentId: string | null,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement {
  return createVerificationDeletionStatement(
    `verification.user_id = ? ${currentId === null ? "" : "AND verification.id <> ?"} AND ${anyUserActionCondition} AND ${condition}`,
    [userId, ...(currentId === null ? [] : [currentId]), ...conditionParams]
  )
}

// What a session started, and what was started to end it. Takes the parameters of the query twice.
export function createAuthSessionVerificationsCondition(authSessionIds: string): string {
  return `verification.session_id IN (${authSessionIds}) OR (verification.action = 'auth_session_deletion' AND verification.target_id IN (${authSessionIds}))`
}

export interface UserVerification {
  id: string
  action: UserAction
  authSessionId: string
  secretHash: Uint8Array
  // Has to belong to the same user.
  target?: { table: "passkey" | "oauth_account" | "session"; id: string } | null
  // Something else the change is about, which has no row to point to.
  identifier?: string
  // Has to be true for the session when the row is inserted.
  condition?: { condition: string; params: unknown[] }
  createdAt: Date
}

// Inserts nothing if the auth session is gone or the condition isn't met.
export function createUserVerificationInsertStatement({
  id,
  action,
  authSessionId,
  secretHash,
  target = null,
  identifier,
  condition,
  createdAt
}: UserVerification): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, secret_hash${identifier === undefined ? "" : ", identifier"}, created_at, expires_at)
SELECT ?, ?, ${target === null ? "NULL" : "target.id"}, session.user_id, session.id, ?${identifier === undefined ? "" : ", ?"}, ?, ? FROM session
${target === null ? "" : `INNER JOIN ${target.table} AS target ON target.id = ? AND target.user_id = session.user_id`}
WHERE session.id = ? ${condition === undefined ? "" : `AND ${condition.condition}`}
RETURNING id`,
    params: [
      id,
      action,
      secretHash,
      ...(identifier === undefined ? [] : [identifier]),
      toUnixSeconds(createdAt),
      toUnixSeconds(createVerificationExpiration(createdAt)),
      ...(target === null ? [] : [target.id]),
      authSessionId,
      ...(condition?.params ?? [])
    ]
  }
}

// Changes nothing. See createVerificationUserLockStatement.
export function createAuthSessionUserLockStatement(authSessionId: string): DatabaseStatement {
  return {
    statement:
      "UPDATE user SET created_at = created_at WHERE id = (SELECT user_id FROM session WHERE id = ?)",
    params: [authSessionId]
  }
}

// The first statement has to return the row it inserted. A change that ends the unfinished ones locks
// the user too. On Postgres it could otherwise miss one that is being started.
export async function insertUserVerification(
  server: Server,
  authSessionId: string,
  statements: DatabaseStatement[]
): Promise<void> {
  let results

  try {
    results = await server.database.transaction([
      createAuthSessionUserLockStatement(authSessionId),
      ...statements
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// Also finds everything that belongs to the rows. The other uses of target_id are never followed.
// SQLite keeps the order of a CROSS JOIN, so it always looks up the related rows with the index.
function createEndedVerificationsQuery(condition: string, otherQuery = ""): string {
  return `WITH RECURSIVE ${otherQuery} ended AS (
SELECT verification.id FROM verification WHERE ${condition}
UNION
SELECT verification.id FROM ended CROSS JOIN verification
WHERE verification.target_id = ended.id AND ${createActionCondition(relatedActions)}
)`
}

export function createVerificationDeletionStatement(
  condition: string,
  params: unknown[],
  returning: "" | "RETURNING id" | "RETURNING action" = ""
): DatabaseStatement {
  return {
    statement: `${createEndedVerificationsQuery(condition)}
DELETE FROM verification WHERE id IN (SELECT id FROM ended) ${returning}`,
    params
  }
}

// For rows of many users at once, which can't all be locked. On Postgres it leaves out what another
// request is using, so it never waits for one that waits for this.
export function createVerificationCleanupStatements(
  dialect: Dialect,
  allowRememberDevice: boolean,
  now: number
): DatabaseStatement[] {
  const createCondition = (expiredAuthSessions: string) =>
    // Turning allowRememberDevice off and on again shouldn't bring them back.
    `verification.expires_at <= ? ${allowRememberDevice ? "" : "OR verification.action = 'remembered_device'"} OR ${createAuthSessionVerificationsCondition(expiredAuthSessions)}`

  if (dialect === "sqlite") {
    return [
      createVerificationDeletionStatement(
        createCondition("SELECT session.id FROM session WHERE session.expires_at <= ?"),
        [now, now, now]
      ),
      { statement: "DELETE FROM session WHERE expires_at <= ?", params: [now] }
    ]
  }

  return [
    // Another request can be extending a session that has just expired, which keeps what it started.
    // Locking the sessions first leaves those out.
    {
      statement: `${createEndedVerificationsQuery(
        createCondition("SELECT expired_session.id FROM expired_session"),
        "expired_session AS MATERIALIZED (SELECT id FROM session WHERE expires_at <= ? FOR UPDATE SKIP LOCKED),"
      )}
DELETE FROM verification WHERE id IN (SELECT id FROM verification WHERE id IN (SELECT id FROM ended) FOR UPDATE SKIP LOCKED)`,
      params: [now, now]
    },
    // What was left out above is only found through its session, so that has to stay too. Deleting it
    // would also delete what it started, and wait for the request that uses it.
    {
      statement: `DELETE FROM session WHERE id IN (SELECT id FROM session WHERE expires_at <= ?
AND NOT EXISTS (SELECT 1 FROM verification WHERE verification.session_id = session.id)
AND NOT EXISTS (SELECT 1 FROM verification WHERE verification.target_id = session.id AND verification.action = 'auth_session_deletion') FOR UPDATE SKIP LOCKED)`,
      params: [now]
    }
  ]
}

// Runs first when several rows of a user change or end. Ending unfinished changes does the same, and
// on Postgres each could otherwise have rows that the other one waits for. Does nothing without a user.
export function createVerificationUserLockStatement(id: string): DatabaseStatement {
  return {
    statement:
      "UPDATE user SET created_at = created_at WHERE id = (SELECT user_id FROM verification WHERE id = ?)",
    params: [id]
  }
}

export async function deleteVerification(
  server: Server,
  id: string,
  actions: readonly VerificationAction[]
): Promise<void> {
  const results = await server.database.transaction([
    createVerificationUserLockStatement(id),
    createVerificationDeletionStatement(
      `verification.id = ? AND ${createActionCondition(actions)}`,
      [id],
      "RETURNING id"
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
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

// For when the user verified their identity without the identity verification session.
export async function setUserIdentityVerified(
  server: Server,
  id: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  const results = await server.database.transaction([
    createVerificationUserLockStatement(id),
    {
      statement: `UPDATE verification SET identity_verified = 1 WHERE id = ? AND ${createUserActionCondition(verifyingAction)} RETURNING id`,
      params: [id]
    },
    ...(server.identityVerification
      ? [
          createVerificationDeletionStatement(
            "verification.target_id = ? AND verification.action = 'identity_verification'",
            [id]
          )
        ]
      : [])
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// The statement has to return the row it inserted for the owner. On Postgres, ending the owner at the
// same moment would otherwise miss that row.
export async function insertRelatedVerification(
  server: Server,
  ownerId: string,
  statement: DatabaseStatement
): Promise<void> {
  const results = await server.database.transaction([
    createVerificationUserLockStatement(ownerId),
    statement
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// Emailed and texted codes are independent, so each has its own row. A new one replaces it.
export function createCodeInsertStatement(
  ownerId: string,
  owner: CodeOwnerAction,
  type: "email_code" | "phone_code",
  codeHash: Uint8Array,
  codeSalt: Uint8Array,
  condition = ""
): DatabaseStatement {
  const action: RelatedAction = `${owner}_${type}`

  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, code_hash, code_salt, created_at, expires_at)
SELECT ?, '${action}', verification.id, verification.user_id, verification.session_id, ?, ?, ?, verification.expires_at FROM verification
WHERE verification.id = ? AND verification.action = '${owner}' ${condition}
ON CONFLICT (id) DO UPDATE SET code_hash = excluded.code_hash, code_salt = excluded.code_salt, created_at = excluded.created_at
RETURNING id`,
    params: [`${ownerId}_${action}`, codeHash, codeSalt, toUnixSeconds(new Date()), ownerId]
  }
}

// The columns only exist for the codes an app has.
export function createCodeQuery(
  owner: CodeOwnerAction,
  emailCode: boolean,
  phoneCode: boolean
): { columns: string; joins: string } {
  const columns = [
    emailCode
      ? "email_code.code_hash AS email_code_hash, email_code.code_salt AS email_code_salt"
      : "NULL AS email_code_hash, NULL AS email_code_salt",
    phoneCode
      ? "phone_code.code_hash AS phone_code_hash, phone_code.code_salt AS phone_code_salt, phone_code.created_at AS phone_code_created_at"
      : "NULL AS phone_code_hash, NULL AS phone_code_salt, NULL AS phone_code_created_at"
  ]

  const joins = [...(emailCode ? ["email_code"] : []), ...(phoneCode ? ["phone_code"] : [])].map(
    (type) =>
      `LEFT JOIN verification AS ${type} ON ${type}.target_id = verification.id AND ${type}.action = '${owner}_${type}'`
  )

  return { columns: columns.join(", "), joins: joins.join("\n") }
}

export function createPhoneNumberVerificationCodeInsertStatement(
  ownerId: string,
  owner: "phone_number_signup" | "phone_number_update",
  codeHash: Uint8Array,
  codeSalt: Uint8Array,
  createdAt: Date,
  condition = ""
): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, code_hash, code_salt, created_at, expires_at)
SELECT ?, 'phone_number_verification_code', verification.id, verification.user_id, verification.session_id, ?, ?, ?, verification.expires_at FROM verification
WHERE verification.id = ? AND verification.action = '${owner}' ${condition}
ON CONFLICT (id) DO UPDATE SET code_hash = excluded.code_hash, code_salt = excluded.code_salt, created_at = excluded.created_at
RETURNING id`,
    params: [
      `${ownerId}_phone_number_verification_code`,
      codeHash,
      codeSalt,
      toUnixSeconds(createdAt),
      ownerId
    ]
  }
}

// Sending another code while one is being checked makes the first one useless. Takes its hash.
export const phoneNumberVerificationCodeCondition =
  "EXISTS (SELECT 1 FROM verification AS phone_code WHERE phone_code.target_id = verification.id AND phone_code.action = 'phone_number_verification_code' AND phone_code.code_hash = ?)"

// The second step of a password reset is verified separately from the first.
export function createPasswordResetTwoFactorInsertStatement(
  passwordResetSessionId: string,
  condition: string,
  params: unknown[]
): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, identity_verified, created_at, expires_at)
SELECT ?, 'password_reset_two_factor', verification.id, verification.user_id, 1, ?, verification.expires_at FROM verification
WHERE verification.id = ? AND ${createActionCondition(passwordResetActions)} AND ${condition}
ON CONFLICT (id) DO UPDATE SET identity_verified = 1
RETURNING id`,
    params: [
      `${passwordResetSessionId}_password_reset_two_factor`,
      toUnixSeconds(new Date()),
      passwordResetSessionId,
      ...params
    ]
  }
}

export function createTwoFactorVerifiedCondition(): string {
  return "EXISTS (SELECT 1 FROM verification AS second_step WHERE second_step.target_id = verification.id AND second_step.action = 'password_reset_two_factor' AND second_step.identity_verified = 1)"
}
