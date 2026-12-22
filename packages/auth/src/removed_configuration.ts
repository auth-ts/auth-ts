import { type AuthDatabase, checkColumnExists } from "./database"
import type { Server } from "./server"

const checkedDatabases = new WeakSet<AuthDatabase>()

// Taking a method out of the config would otherwise let the other methods into accounts that
// require it. It is looked up once, since only a configured method can add such an account.
export async function checkRemovedConfiguration(server: Server): Promise<void> {
  const { authMethods, database } = server

  if (authMethods.passkey || checkedDatabases.has(database)) {
    return
  }

  if (await checkColumnExists(database, "user", "passkey_only")) {
    const row = await database.queryOne("SELECT id FROM user WHERE passkey_only = 1 LIMIT 1", [])

    if (row !== null) {
      throw new Error(
        "passkey is missing from createAuth, but some accounts can only sign in with one. Add it back, with enabled: false to keep passkeys off, or turn off passkey-only sign-in for them first."
      )
    }
  }

  checkedDatabases.add(database)
}
