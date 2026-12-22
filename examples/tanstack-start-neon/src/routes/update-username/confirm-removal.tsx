import { InvalidUsernameUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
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

  const { usernameUpdateSession } = await redirectOnError(
    auth.validateRequestUsernameUpdateSessionToken(getRequest()),
    InvalidUsernameUpdateSessionTokenError,
    "/account",
    "username_update_session_token"
  )

  if (usernameUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "username_update_session_token")
  }

  if (!usernameUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (!usernameUpdateSession.removal) {
    redirectTo("/update-username/set-new-username")
  }

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  return { userDisplayUsername: user.displayUsername }
})

export const Route = createFileRoute("/update-username/confirm-removal")({
  head: () => ({
    meta: [{ title: "Remove your username | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateUsernameConfirmRemovalPage
})

function UpdateUsernameConfirmRemovalPage() {
  const { userDisplayUsername } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_username_removal" | "cancel_username_update") {
    void run(action, async () => {
      const result = await authClient.sendAction(action)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_username_update_session_token" ||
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
      <h1>Remove your username</h1>
      <p>
        Are you sure you want to remove the username "{userDisplayUsername}"? You won't be able to
        sign in with it, and someone else will be able to take it.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_username_removal")}
        >
          Remove username
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_username_update")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
