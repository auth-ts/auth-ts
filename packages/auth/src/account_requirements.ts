import type { ParentField, Where } from "./database_adapter"
import type { SharedServer } from "./server"

// What an account can ask of whoever signs in. Each needs an option, but an app without it can share its
// database with one that has it, for example while a new config is deployed. The column can appear at
// any moment then. So the database is asked every time, and nothing remembers the answer.

export interface AccountRequirements {
  passkeyOnly: boolean
  twoFactorEnabled: boolean
}

export function createPasskeyOnlyCondition(
  server: SharedServer,
  passkeyOnly: boolean
): Pick<Where<"user", never>, "passkeyOnly"> {
  return { passkeyOnly: server.passkeyOnlyTables ? passkeyOnly : { optional: passkeyOnly } }
}

export function createTwoFactorCondition(
  server: SharedServer,
  twoFactorEnabled: boolean
): Pick<Where<"user", never>, "twoFactorEnabled"> {
  return { twoFactorEnabled: server.twoFactor ? twoFactorEnabled : { optional: twoFactorEnabled } }
}

interface UserInclude {
  table: "user"
  where: Where<"user">
  select: readonly ["id"]
}

// A field that may not exist can't be selected. These find the user if it's on.
export function createRequirementIncludes(
  server: SharedServer,
  id: ParentField
): { passkeyOnlyUser?: UserInclude; twoFactorUser?: UserInclude } {
  const createInclude = (condition: Where<"user">): UserInclude => ({
    table: "user",
    where: { id, ...condition },
    select: ["id"]
  })

  return {
    ...(!server.passkeyOnlyTables && {
      passkeyOnlyUser: createInclude(createPasskeyOnlyCondition(server, true))
    }),
    ...(!server.twoFactor && {
      twoFactorUser: createInclude(createTwoFactorCondition(server, true))
    })
  }
}

// From the selected fields of the options that are there, and the includes for the others.
export function readRequirements(
  user: Partial<AccountRequirements>,
  { passkeyOnlyUser, twoFactorUser }: { passkeyOnlyUser?: unknown; twoFactorUser?: unknown }
): AccountRequirements {
  return {
    passkeyOnly: user.passkeyOnly ?? Boolean(passkeyOnlyUser),
    twoFactorEnabled: user.twoFactorEnabled ?? Boolean(twoFactorUser)
  }
}
