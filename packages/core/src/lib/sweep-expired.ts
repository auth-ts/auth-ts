import type { AuthInternals } from "../core/auth-internals"
import { defer } from "./defer"

/** Deletes expired rows; await it without `waitUntil`. */
export function sweepExpired(
  internals: AuthInternals,
  table: "sessions" | "verifications" | "rateLimits",
  where: { createdAt: { lt: Date } } | { updatedAt: { lt: Date } }
) {
  if (internals.config.cleanup === "manual") return

  return defer(internals, "sweep", internals.db.delete({ table, where }))
}
