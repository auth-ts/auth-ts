import type { DatabaseAdapter } from "./database_adapter"
import type { SharedServer } from "./server"
import { createCleanupSteps } from "./verification"

// Expired records are ignored everywhere, so this only keeps the tables small.
export async function cleanDatabase({
  database,
  allowRememberDevice,
  session
}: SharedServer): Promise<void> {
  await database.transaction(createCleanupSteps(allowRememberDevice, new Date(), session.maxAge))
}

// Waits a day, because the clock of another server can be behind.
export async function cleanRateLimits(database: DatabaseAdapter): Promise<void> {
  await database.delete("rateLimit", {
    where: { resetAt: { lte: Date.now() - 24 * 60 * 60 * 1000 } },
    cleanup: true
  })
}
