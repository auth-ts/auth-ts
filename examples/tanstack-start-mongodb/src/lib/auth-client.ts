import { createAuthClient } from "@auth-ts/auth/client"

let shownSessionId: string | undefined

// Another tab can switch accounts. The server refuses changes from a page that still shows the old one.
export function setShownSessionId(sessionId: string | undefined): void {
  shownSessionId = sessionId
}

export const authClient = createAuthClient({ getSessionId: () => shownSessionId })
