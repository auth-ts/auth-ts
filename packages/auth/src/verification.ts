import type { VerifyingAction } from "./action_definitions"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import type { Server } from "./server"
import { toUnixSeconds } from "./time"

type SignupAction = "signup" | "phone_number_signup"

type SigninAction = "email_code_signin" | "phone_code_signin" | "passkey_signin" | "oauth_signin"

export type PasswordResetAction =
  | "password_reset"
  | "username_password_reset"
  | "phone_number_password_reset"
  | "username_phone_number_password_reset"

// What a signed-in user has to verify their identity for.
export type UserAction =
  | "email_address_update"
  | "phone_number_update"
  | "username_update"
  | "password_update"
  | "initial_password_update"
  | "passkey_registration"
  | "passkey_deletion"
  | "passkey_only_update"
  | "passkey_only_removal"
  | "recovery_code_generation"
  | "auth_session_deletion"
  | "other_auth_sessions_deletion"
  | "account_deletion"
  | "oauth_account_connection"
  | "oauth_account_disconnection"
  | "two_factor_registration"
  | "two_factor_deletion"
  | "application"

// Its target_id is the verification it belongs to.
type RelatedAction =
  | "identity_verification"
  | "identity_verification_user_password"
  | "identity_verification_email_code"
  | "identity_verification_phone_code"
  | "identity_verification_oauth"
  | "phone_number_verification_code"
  | "password_reset_two_factor"
  | "two_factor_verification"
  | "two_factor_verification_email_code"
  | "two_factor_verification_phone_code"
  | "two_factor_registration_email_code"
  | "two_factor_registration_phone_code"

export type VerificationAction =
  | SignupAction
  | SigninAction
  | PasswordResetAction
  | "account_recovery"
  | UserAction
  | RelatedAction

export const passwordResetActions: PasswordResetAction[] = [
  "password_reset",
  "username_password_reset",
  "phone_number_password_reset",
  "username_phone_number_password_reset"
]

type CodeOwnerAction =
  | "identity_verification"
  | "two_factor_verification"
  | "two_factor_registration"

const relatedActions: Record<RelatedAction, true> = {
  identity_verification: true,
  identity_verification_user_password: true,
  identity_verification_email_code: true,
  identity_verification_phone_code: true,
  identity_verification_oauth: true,
  phone_number_verification_code: true,
  password_reset_two_factor: true,
  two_factor_verification: true,
  two_factor_verification_email_code: true,
  two_factor_verification_phone_code: true,
  two_factor_registration_email_code: true,
  two_factor_registration_phone_code: true
}

const userActions: Record<VerifyingAction, UserAction[]> = {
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

const verificationDurationSeconds = 60 * 60

export function createVerificationExpiration(createdAt: Date): Date {
  return new Date(createdAt.getTime() + verificationDurationSeconds * 1000)
}

export function createActionCondition(actions: VerificationAction[]): string {
  return `verification.action IN (${actions.map((action) => `'${action}'`).join(", ")})`
}

export function createUserActionCondition(verifyingAction: VerifyingAction): string {
  return createActionCondition(userActions[verifyingAction])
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
  createdAt: Date
}

// Inserts nothing if the auth session is gone.
export function createUserVerificationInsertStatement({
  id,
  action,
  authSessionId,
  secretHash,
  target = null,
  createdAt
}: UserVerification): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, secret_hash, created_at, expires_at)
SELECT ?, ?, ${target === null ? "NULL" : "target.id"}, session.user_id, session.id, ?, ?, ? FROM session
${target === null ? "" : `INNER JOIN ${target.table} AS target ON target.id = ? AND target.user_id = session.user_id`}
WHERE session.id = ?
RETURNING id`,
    params: [
      id,
      action,
      secretHash,
      toUnixSeconds(createdAt),
      toUnixSeconds(createVerificationExpiration(createdAt)),
      ...(target === null ? [] : [target.id]),
      authSessionId
    ]
  }
}

// The first statement has to return the row it inserted.
export async function insertUserVerification(
  server: Server,
  statements: DatabaseStatement[]
): Promise<void> {
  let results

  try {
    results = await server.database.transaction(statements)
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// Also deletes everything that belongs to the rows. The other uses of target_id are never followed.
// SQLite keeps the order of a CROSS JOIN, so it always looks up the related rows with the index.
export function createVerificationDeletionStatement(
  condition: string,
  params: unknown[],
  returning: "" | "RETURNING id" | "RETURNING action" = ""
): DatabaseStatement {
  return {
    statement: `WITH RECURSIVE ended AS (
SELECT verification.id FROM verification WHERE ${condition}
UNION
SELECT verification.id FROM ended CROSS JOIN verification
WHERE verification.target_id = ended.id AND ${createActionCondition(Object.keys(relatedActions) as RelatedAction[])}
)
DELETE FROM verification WHERE id IN (SELECT id FROM ended) ${returning}`,
    params
  }
}

export async function deleteVerification(
  server: Server,
  id: string,
  actions: VerificationAction[]
): Promise<void> {
  const { statement, params } = createVerificationDeletionStatement(
    `verification.id = ? AND ${createActionCondition(actions)}`,
    [id],
    "RETURNING id"
  )

  const result = await server.database.query(statement, params)

  if (result.count() < 1) {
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
export function createUserIdentityVerifiedStatements(
  server: Server,
  id: string,
  verifyingAction: VerifyingAction
): DatabaseStatement[] {
  return [
    {
      statement: `UPDATE verification SET identity_verified = 1 WHERE id = ? AND ${createUserActionCondition(verifyingAction)} AND identity_verified = 0 RETURNING id`,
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
  ]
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
  code: string,
  createdAt: Date,
  condition = ""
): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, code, created_at, expires_at)
SELECT ?, 'phone_number_verification_code', verification.id, verification.user_id, verification.session_id, ?, ?, verification.expires_at FROM verification
WHERE verification.id = ? AND verification.action = '${owner}' ${condition}
ON CONFLICT (id) DO UPDATE SET code = excluded.code, created_at = excluded.created_at
RETURNING id`,
    params: [`${ownerId}_phone_number_verification_code`, code, toUnixSeconds(createdAt), ownerId]
  }
}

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
  return "EXISTS (SELECT 1 FROM verification AS two_factor WHERE two_factor.target_id = verification.id AND two_factor.action = 'password_reset_two_factor' AND two_factor.identity_verified = 1)"
}
