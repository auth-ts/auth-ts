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

    const [user, [passkey]] = await Promise.all([
      auth.getUser(session.userId),
      auth.getUserPasskeys(session.userId)
    ])

    // All passkeys of a user have the same one.
    return passkey === undefined
      ? null
      : { webauthnUserHandle: passkey.webauthnUserHandle, username: getPasskeyUsername(user) }
  })

// Password managers may ignore this, so nothing should wait for it or depend on it.
async function updatePasskeyUsername(sessionId: string | undefined): Promise<void> {
  try {
    // Firefox and older browsers don't have it.
    if (!window.PublicKeyCredential?.signalCurrentUserDetails) {
      return
    }

    const user = await loadPasskeyUser({ data: sessionId })

    if (user === null) {
      return
    }

    // These must match what createPasskeyCredential used.
    await PublicKeyCredential.signalCurrentUserDetails({
      rpId: window.location.hostname,
      userId: new TextEncoder()
        .encode(user.webauthnUserHandle)
        .toBase64({ alphabet: "base64url", omitPadding: true }),
      name: user.username,
      displayName: user.username
    })
  } catch (error) {
    console.error(error)
  }
}

// Sends a change of what the user's passkeys are named after, and updates their name if it worked.
export async function changePasskeyUsername<Result extends { ok: boolean }>(
  sendChange: () => Promise<Result>
): Promise<Result> {
  // The page can show another account by the time the change finishes.
  const sessionId = getShownSessionId()
  const result = await sendChange()

  if (result.ok) {
    void updatePasskeyUsername(sessionId)
  }

  return result
}
