import { InvalidUsernameUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_username_verify_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { usernameUpdateSession } = await redirectOnError(
    auth.validateRequestUsernameUpdateSessionToken(getRequest()),
    InvalidUsernameUpdateSessionTokenError,
    "/account",
    "username_update_session_token"
  )

  if (usernameUpdateSession.sessionId !== session.id) {
    redirectTo("/account", "username_update_session_token")
  }

  if (usernameUpdateSession.identityVerified) {
    redirectTo("/update-username/set-new-username")
  }

  const user = await redirectOnError(
    auth.getUser(session.userId),
    ItemNotFoundError,
    "/sign-in",
    "username_update_session_token"
  )

  return {
    usernameUpdateSessionId: usernameUpdateSession.id,
    username: user.emailAddress ?? user.phoneNumber ?? user.username ?? ""
  }
})

export const Route = createFileRoute("/update-username/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateUsernameVerifyPasswordPage
})

function UpdateUsernameVerifyPasswordPage() {
  const { usernameUpdateSessionId, username } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (errorCode === "invalid_username_update_session_token" || errorCode === "session_mismatch") {
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_username_update_user_password", {
        usernameUpdateSessionId,
        password
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/update-username/set-new-username" })
    })
  }

  return (
    <>
      <h1>Verify your password</h1>
      <form id="verify-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} hidden readOnly />
        <label htmlFor="verify-password-form-password-input">Password</label>
        <input
          id="verify-password-form-password-input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button id="verify-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="cancel-button"
        className="link-button"
        disabled={pending !== null}
        onClick={() => navigate({ to: "/verify-identity" })}
      >
        Cancel
      </button>
    </>
  )
}
