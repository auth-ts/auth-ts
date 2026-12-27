import type { User } from "@auth-ts/auth"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "./auth"
import { requireSession } from "./session"

// The name that password managers show for the user's passkeys.
export function getPasskeyUsername(user: User): string {
  return user.emailAddress ?? user.phoneNumber ?? user.name ?? user.id
}

const loadPasskeyUser = createServerFn().handler(async () => {
  const { session } = await requireSession()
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

    const { userId, username } = await loadPasskeyUser()

    // These must match what createPasskeyCredential used.
    await PublicKeyCredential.signalCurrentUserDetails({
      rpId: window.location.hostname,
      userId: new TextEncoder()
        .encode(userId)
        .toBase64({ alphabet: "base64url", omitPadding: true }),
      name: username,
      displayName: username
    })
  } catch (error) {
    console.error(error)
  }
}
