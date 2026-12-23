import type { DatabaseAdapter } from "./database_adapter"
import type { Server } from "./server"

const removableOptions = [
  {
    field: "passkeyOnly",
    isConfigured: (server: Server) => server.passkeyOnlyTables,
    message:
      "Some accounts can only sign in with a passkey, but createAuth doesn't have passkey: { allowPasskeyOnly: true }. Add it back, with enabled: false to keep passkeys off, or turn off passkey-only sign-in for them first.",
    checkedDatabases: new WeakSet<DatabaseAdapter>()
  },
  {
    field: "twoFactorEnabled",
    isConfigured: (server: Server) => server.twoFactor,
    message:
      "Some accounts have two-step verification, but createAuth doesn't have password: { twoFactor }. Add it back, with enabled: false to stop new registrations, or turn off two-step verification for them first.",
    checkedDatabases: new WeakSet<DatabaseAdapter>()
  }
] as const

// Taking an option out of the config would otherwise let weaker methods into accounts that chose
// more. Each is looked up once, since only the option can add such an account.
export async function checkRemovedConfiguration(server: Server): Promise<void> {
  const { database } = server

  for (const { field, isConfigured, message, checkedDatabases } of removableOptions) {
    if (isConfigured(server) || checkedDatabases.has(database)) {
      continue
    }

    const user = await database.findOne("user", {
      where: { [field]: true },
      select: ["id"],
      optional: [field]
    })

    if (user !== null) {
      throw new Error(message)
    }

    checkedDatabases.add(database)
  }
}
