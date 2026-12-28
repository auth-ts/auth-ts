import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

let shownSessionId: string | undefined

// Another tab can switch accounts. The server refuses changes from a page that still shows the old one.
export function setShownSessionId(sessionId: string | undefined): void {
  shownSessionId = sessionId
}

export function getShownSessionId(): string | undefined {
  return shownSessionId
}

export const authClient = createAuthClient<typeof auth>({ getSessionId: getShownSessionId })
