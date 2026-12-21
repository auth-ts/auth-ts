import type { DatabaseStatement } from "./database"
import { getOAuthProvider } from "./oauth"
import type { Server } from "./server"

// Whether the user can still sign in without this passkey or connected account.
export function createOtherSigninMethodCondition(
  server: Server,
  userId: string,
  removedId: string
): { condition: string; params: unknown[] } {
  const { password, passkey } = server.enabledAuthMethods

  const providers = Object.keys(server.oauthProviders).filter(
    (provider) => getOAuthProvider(server, provider) !== null
  )

  const conditions: string[] = []
  const params: unknown[] = []

  for (const { column, hasCode, on } of [
    {
      column: "email_address",
      hasCode: server.signinEmailCode || server.passwordResetEmailCode,
      on: server.emailAddress
    },
    {
      column: "phone_number",
      hasCode: server.signinPhoneCode || server.passwordResetPhoneCode,
      on: server.phoneNumber
    }
  ]) {
    if (hasCode) {
      conditions.push(`EXISTS (SELECT 1 FROM user WHERE id = ? AND ${column} IS NOT NULL)`)
      params.push(userId)
    } else if (on && password) {
      // Without a code to reset it, a user needs to have a password already.
      conditions.push(
        `EXISTS (SELECT 1 FROM user WHERE id = ? AND ${column} IS NOT NULL AND password_hash IS NOT NULL)`
      )

      params.push(userId)
    }
  }

  if (passkey) {
    conditions.push("EXISTS (SELECT 1 FROM passkey WHERE user_id = ? AND id <> ?)")
    params.push(userId, removedId)
  }

  if (providers.length > 0) {
    conditions.push(
      `EXISTS (SELECT 1 FROM oauth_account WHERE user_id = ? AND id <> ? AND provider IN (${providers.map(() => "?").join(", ")}))`
    )

    params.push(userId, removedId, ...providers)
  }

  return { condition: `(${conditions.join(" OR ")})`, params }
}

export async function checkOtherSigninMethod(
  server: Server,
  userId: string,
  removedId: string
): Promise<boolean> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, removedId)

  const row = await server.database.queryOne(`SELECT id FROM user WHERE id = ? AND ${condition}`, [
    userId,
    ...params
  ])

  return row !== null
}

// Changes nothing, but a second removal has to wait until the first one is finished.
export function createSigninMethodLockStatement(userId: string): DatabaseStatement {
  return { statement: "UPDATE user SET created_at = created_at WHERE id = ?", params: [userId] }
}
