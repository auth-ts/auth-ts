import { InvalidPasswordUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { passwordUpdateSession } = await redirectOnError(
    auth.validateRequestPasswordUpdateSessionToken(getRequest()),
    InvalidPasswordUpdateSessionTokenError,
    "/account",
    "password_update_session_token"
  )

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "password_update_session_token")
  }

  if (!passwordUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (!passwordUpdateSession.removal) {
    redirectTo("/update-password/set-new-password")
  }
})

export const Route = createFileRoute("/update-password/confirm-removal")({
  head: () => ({
    meta: [{ title: "Remove your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePasswordConfirmRemovalPage
})

function UpdatePasswordConfirmRemovalPage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_password_removal" | "cancel_password_update") {
    void run(action, async () => {
      const result = await authClient.sendAction(action)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_password_update_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        if (result.errorCode === "last_signin_method") {
          alert(getErrorMessage(result.errorCode))
          await navigate({ to: "/account" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Remove your password</h1>
      <p>
        Are you sure you want to remove your password? You will need another way to sign in, and you
        can set a new password later.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_password_removal")}
        >
          Remove password
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_password_update")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
