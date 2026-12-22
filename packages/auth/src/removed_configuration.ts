import { type AuthDatabase, checkColumnExists } from "./database"
import type { Server } from "./server"

const checkedDatabases = new WeakSet<AuthDatabase>()

// Taking the option out of the config would otherwise let the other methods into accounts that
// only allow passkeys. It is looked up once, since only the option can add such an account.
export async function checkRemovedConfiguration(server: Server): Promise<void> {
  const { database } = server

  if (server.passkeyOnlyTables || checkedDatabases.has(database)) {
    return
  }

  if (await checkColumnExists(database, "user", "passkey_only")) {
    const row = await database.queryOne("SELECT id FROM user WHERE passkey_only = 1 LIMIT 1", [])

    if (row !== null) {
      throw new Error(
        "Some accounts can only sign in with a passkey, but createAuth doesn't have passkey: { allowPasskeyOnly: true }. Add it back, with enabled: false to keep passkeys off, or turn off passkey-only sign-in for them first."
      )
    }
  }

  checkedDatabases.add(database)
}
