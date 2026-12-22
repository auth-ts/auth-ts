import type { DatabaseStatement } from "./database"
import { getOAuthProvider } from "./oauth"
import type { Server } from "./server"

export interface RemovedSigninMethod {
  emailAddress?: boolean
  phoneNumber?: boolean
  username?: boolean
  password?: boolean
  passkeyId?: string
  oauthAccountId?: string
}

// Whether the user can still sign in without what is being removed.
export function createOtherSigninMethodCondition(
  server: Server,
  userId: string,
  removed: RemovedSigninMethod
): { condition: string; params: unknown[] } {
  const { password, passkey } = server.enabledAuthMethods

  const providers = Object.keys(server.oauthProviders).filter(
    (provider) => getOAuthProvider(server, provider) !== null
  )

  const conditions: string[] = []
  const params: unknown[] = []

  for (const { column, signinCode, resetCode, on } of [
    {
      column: "email_address",
      signinCode: server.signinEmailCode,
      resetCode: server.passwordResetEmailCode,
      on: server.emailAddress && !removed.emailAddress
    },
    {
      column: "phone_number",
      signinCode: server.signinPhoneCode,
      resetCode: server.passwordResetPhoneCode,
      on: server.phoneNumber && !removed.phoneNumber
    },
    {
      column: "username",
      signinCode: false,
      resetCode: false,
      on: server.username && !removed.username
    }
  ]) {
    if (!on) {
      continue
    }

    // A reset code is only enough for someone who isn't giving up their password.
    if (signinCode || (resetCode && !removed.password)) {
      conditions.push(`EXISTS (SELECT 1 FROM user WHERE id = ? AND ${column} IS NOT NULL)`)
      params.push(userId)
    } else if (password && !removed.password) {
      conditions.push(
        `EXISTS (SELECT 1 FROM user WHERE id = ? AND ${column} IS NOT NULL AND password_hash IS NOT NULL)`
      )

      params.push(userId)
    }
  }

  if (providers.length > 0) {
    conditions.push(
      `EXISTS (SELECT 1 FROM oauth_account WHERE user_id = ? AND id <> ? AND provider IN (${providers.map(() => "?").join(", ")}))`
    )

    params.push(userId, removed.oauthAccountId ?? "", ...providers)
  }

  const alternatives: string[] = []

  if (conditions.length > 0) {
    alternatives.push(
      `((${conditions.join(" OR ")}) AND EXISTS (SELECT 1 FROM user WHERE id = ? AND ${createNotPasskeyOnlyCondition(server)}))`
    )

    params.push(userId)
  }

  if (passkey) {
    alternatives.push("EXISTS (SELECT 1 FROM passkey WHERE user_id = ? AND id <> ?)")
    params.push(userId, removed.passkeyId ?? "")
  }

  return {
    condition: alternatives.length > 0 ? `(${alternatives.join(" OR ")})` : "1 = 0",
    params
  }
}

export async function checkOtherSigninMethod(
  server: Server,
  userId: string,
  removed: RemovedSigninMethod
): Promise<boolean> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, removed)

  const row = await server.database.queryOne(`SELECT id FROM user WHERE id = ? AND ${condition}`, [
    userId,
    ...params
  ])

  return row !== null
}

// Changes nothing, but another change that depends on it has to wait until this one is finished.
export function createSigninMethodLockStatement(userId: string): DatabaseStatement {
  return { statement: "UPDATE user SET created_at = created_at WHERE id = ?", params: [userId] }
}

// The column is there when passkeys are configured, even while they are turned off.
export function createNotPasskeyOnlyCondition(server: Server): string {
  return server.authMethods.passkey ? "user.passkey_only = 0" : "1 = 1"
}

// Sign-in has to wait for a change to passkey-only sign-in, which only exists with passkeys.
export function createPasskeyOnlyLockStatements(
  server: Server,
  userId: string
): DatabaseStatement[] {
  return server.authMethods.passkey ? [createSigninMethodLockStatement(userId)] : []
}
