import type { AuthInternals } from "../core/auth-internals"
import { errorName } from "./logger"

/** Logs failures; await it without `waitUntil`. */
export function defer(
  internals: AuthInternals,
  label: string,
  work: Promise<unknown>
) {
  const settled = work.then(
    () => undefined,
    (error) => {
      internals.log.error(`${label} failed`, { errorName: errorName(error) })
      internals.log.debug(`${label} failed`, { error: String(error) })
    }
  )

  if (internals.config.waitUntil) {
    internals.config.waitUntil(settled)
    return
  }

  return settled
}
