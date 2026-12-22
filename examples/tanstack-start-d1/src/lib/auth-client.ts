import { createAuthClient } from "@auth-ts/auth/client"

let shownAuthSessionId: string | undefined

// Another tab can switch accounts. The server refuses changes from a page that still shows the old one.
export function setShownAuthSessionId(authSessionId: string | undefined): void {
  shownAuthSessionId = authSessionId
}

export const authClient = createAuthClient({ getAuthSessionId: () => shownAuthSessionId })
