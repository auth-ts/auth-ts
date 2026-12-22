import { type AuthDatabase, checkColumnExists } from "./database"
import type { Server } from "./server"

const removableOptions = [
  {
    column: "passkey_only",
    accountCondition: "passkey_only = 1",
    isConfigured: (server: Server) => server.passkeyOnlyTables,
    message:
      "Some accounts can only sign in with a passkey, but createAuth doesn't have passkey: { allowPasskeyOnly: true }. Add it back, with enabled: false to keep passkeys off, or turn off passkey-only sign-in for them first.",
    checkedDatabases: new WeakSet<AuthDatabase>()
  },
  {
    column: "two_factor_method",
    accountCondition: "two_factor_method IS NOT NULL",
    isConfigured: (server: Server) => server.twoFactor,
    message:
      "Some accounts have two-step verification, but createAuth doesn't have password: { twoFactor }. Add it back, with enabled: false to stop new registrations, or turn off two-step verification for them first.",
    checkedDatabases: new WeakSet<AuthDatabase>()
  }
]

// Taking an option out of the config would otherwise let weaker methods into accounts that chose
// more. Each is looked up once, since only the option can add such an account.
export async function checkRemovedConfiguration(server: Server): Promise<void> {
  const { database } = server

  for (const option of removableOptions) {
    const { column, accountCondition, isConfigured, message, checkedDatabases } = option

    if (isConfigured(server) || checkedDatabases.has(database)) {
      continue
    }

    if (await checkColumnExists(database, "user", column)) {
      const row = await database.queryOne(
        `SELECT id FROM user WHERE ${accountCondition} LIMIT 1`,
        []
      )

      if (row !== null) {
        throw new Error(message)
      }
    }

    checkedDatabases.add(database)
  }
}
