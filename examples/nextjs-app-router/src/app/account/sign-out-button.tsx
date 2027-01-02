"use client"

import { authClient } from "@/lib/auth-client"
import { runAction } from "@/lib/run-action"

export function SignOutButton() {
  function signOut() {
    void runAction(async () => {
      const result = await authClient.sendAction("sign_out")

      // The session may have ended already, such as from another device.
      if (!result.ok && result.errorCode !== "invalid_session_token") return result.errorCode

      window.location.href = "/sign-in"
    })
  }

  return <button onClick={signOut}>Sign out</button>
}
