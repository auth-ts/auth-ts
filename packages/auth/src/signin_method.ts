import type { Check, UpdateStep } from "./database_adapter"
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
export function createOtherSigninMethodCheck(
  server: Server,
  userId: string,
  removed: RemovedSigninMethod
): Check {
  const { password, passkey } = server.enabledAuthMethods

  const providers = Object.keys(server.oauthProviders).filter(
    (provider) => getOAuthProvider(server, provider) !== null
  )

  const user = { id: userId, ...createNotPasskeyOnlyCondition(server) }
  const alternatives: Check[][] = []

  for (const { field, signinCode, resetCode, on } of [
    {
      field: "emailAddress",
      signinCode: server.signinEmailCode,
      resetCode: server.passwordResetEmailCode,
      on: server.emailAddress && !removed.emailAddress
    },
    {
      field: "phoneNumber",
      signinCode: server.signinPhoneCode,
      resetCode: server.passwordResetPhoneCode,
      on: server.phoneNumber && !removed.phoneNumber
    },
    {
      field: "username",
      signinCode: false,
      resetCode: false,
      on: server.username && !removed.username
    }
  ] as const) {
    if (!on) {
      continue
    }

    // A reset code is only enough for someone who isn't giving up their password.
    if (signinCode || (resetCode && !removed.password)) {
      alternatives.push([{ exists: "user", where: { ...user, [field]: { not: null } } }])
    } else if (password && !removed.password) {
      alternatives.push([
        {
          exists: "user",
          where: { ...user, [field]: { not: null }, passwordHash: { not: null } }
        }
      ])
    }
  }

  if (providers.length > 0) {
    alternatives.push([
      {
        exists: "oauthAccount",
        where: {
          userId,
          provider: { in: providers },
          ...(removed.oauthAccountId !== undefined && { id: { not: removed.oauthAccountId } })
        }
      },
      ...(server.passkeyOnlyTables ? [{ exists: "user", where: user } as const] : [])
    ])
  }

  if (passkey) {
    alternatives.push([
      {
        exists: "passkey",
        where: {
          userId,
          ...(removed.passkeyId !== undefined && { id: { not: removed.passkeyId } })
        }
      }
    ])
  }

  return { anyOf: alternatives }
}

export async function checkOtherSigninMethod(
  server: Server,
  userId: string,
  removed: RemovedSigninMethod
): Promise<boolean> {
  const user = await server.database.findOne("user", {
    where: { id: userId },
    when: [createOtherSigninMethodCheck(server, userId, removed)],
    select: ["id"]
  })

  return user !== null
}

// Changes nothing, but another change that depends on it has to wait until this one is finished.
export function createSigninMethodLockStep(userId: string): UpdateStep<"user"> {
  return { update: "user", where: { id: userId }, set: {} }
}

// These add nothing without allowPasskeyOnly. The field is there even while passkeys are off.
export function createNotPasskeyOnlyCondition(server: Server): { passkeyOnly?: false } {
  return server.passkeyOnlyTables ? { passkeyOnly: false } : {}
}

// Sign-in has to wait for a change to passkey-only sign-in.
export function createPasskeyOnlyLockSteps(server: Server, userId: string): UpdateStep<"user">[] {
  return server.passkeyOnlyTables ? [createSigninMethodLockStep(userId)] : []
}
