import type { Hint } from "../../shared/hint-cookie"
import { readHints, winningHint } from "../../shared/hint-cookie"
import type { AuthClientConfig } from "../core/auth-client-config"

/** Whether the auth server is on a different origin than the page. */
function isCrossOrigin(baseURL: string) {
  const here = globalThis.location?.origin
  if (!baseURL || !here) return false

  try {
    return new URL(baseURL, here).origin !== here
  } catch {
    return false
  }
}

/** The winning hint; `null` if contested. */
export function readHint() {
  return winningHint(readHints(globalThis.document?.cookie))
}

/** Deletes a user's hint by exact name. */
export function forgetHint(hint: Hint | null | undefined) {
  if (hint?.userId === undefined) return
  // biome-ignore lint/suspicious/noDocumentCookie: a delete of one exact name
  globalThis.document.cookie = `${hint.name}=; Path=/; Max-Age=0`
}

/** Browser hints never decide native session state. */
export function mayHaveSession(config: AuthClientConfig) {
  if (config.sessionStorage) return true
  if (globalThis.document?.cookie === undefined) return true

  const hints = readHints(globalThis.document.cookie)
  const hint = winningHint(hints)
  if (hint === null) return true
  // `out` beside a named user is doubtful
  if (hint) return hints.some(({ userId }) => userId !== undefined)

  return isCrossOrigin(config.baseURL)
}
