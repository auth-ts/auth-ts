import type { User } from "@auth-ts/auth"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "./auth"
import { getShownSessionId } from "./auth-client"
import { requireSession } from "./session"

// The name that password managers show for the user's passkeys.
export function getPasskeyUsername(user: User): string {
  return user.emailAddress ?? user.phoneNumber ?? user.name ?? user.id
}

const loadPasskeyUser = createServerFn()
  .validator((sessionId: string | undefined) => sessionId)
  .handler(async ({ data: sessionId }) => {
    const { session } = await requireSession()

    // Another tab may have switched accounts since the change.
    if (session.id !== sessionId) {
      return null
    }

    const user = await auth.getUser(session.userId)
    return { userId: user.id, username: getPasskeyUsername(user) }
  })

// Password managers may ignore this, so nothing should wait for it or depend on it.
export async function updatePasskeyUsername(): Promise<void> {
  try {
    // Firefox and older browsers don't have it.
    if (!window.PublicKeyCredential?.signalCurrentUserDetails) {
      return
    }

    const user = await loadPasskeyUser({ data: getShownSessionId() })

    if (user === null) {
      return
    }

    // These must match what createPasskeyCredential used.
    await PublicKeyCredential.signalCurrentUserDetails({
      rpId: window.location.hostname,
      userId: new TextEncoder()
        .encode(user.userId)
        .toBase64({ alphabet: "base64url", omitPadding: true }),
      name: user.username,
      displayName: user.username
    })
  } catch (error) {
    console.error(error)
  }
}
