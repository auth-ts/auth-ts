import { InvalidUsernameUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { useState } from "react"
import { auth } from "../../lib/auth"
import { authClient, getShownSessionId } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { updatePasskeyUsername } from "../../lib/passkey-username"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import { useUsernameAvailability } from "../../lib/username"
import stylesheet from "../../styles/update_username_set_new_username.css?url"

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

  if (!usernameUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  const user = await redirectOnError(auth.getUser(session.userId), ItemNotFoundError, "/sign-in")

  return { currentUsername: user.username, currentDisplayUsername: user.displayUsername }
})

export const Route = createFileRoute("/update-username/set-new-username")({
  head: () => ({
    meta: [{ title: "Set your new username | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateUsernameSetNewUsernamePage
})

function UpdateUsernameSetNewUsernamePage() {
  const { currentUsername, currentDisplayUsername } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [username, setUsername] = useState(currentDisplayUsername ?? "")
  const [takenUsername, setTakenUsername] = useState("")
  const message = useUsernameAvailability(username, currentUsername, takenUsername)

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

    void run("submit", async () => {
      const sessionId = getShownSessionId()

      const result = await authClient.sendAction("set_username_update_new_username", {
        newUsername: username
      })

      if (!result.ok) {
        if (result.errorCode === "username_already_used") {
          setTakenUsername(username)
        }

        return await handleErrorCode(result.errorCode)
      }

      void updatePasskeyUsername(sessionId)
      await navigate({ to: "/account" })
    })
  }

  function handleRemove() {
    if (
      !confirm(
        `Are you sure you want to remove the username "${currentDisplayUsername}"? You won't be able to sign in with it, and someone else will be able to take it.`
      )
    ) {
      return
    }

    void run("remove", async () => {
      const sessionId = getShownSessionId()

      const result = await authClient.sendAction("set_username_update_new_username", {
        newUsername: null
      })

      if (!result.ok && result.errorCode === "last_signin_method") {
        alert(getErrorMessage(result.errorCode))
        await navigate({ to: "/account" })
        return
      }

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      void updatePasskeyUsername(sessionId)
      await navigate({ to: "/account" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_username_update")

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Set your new username</h1>
      <form id="set-new-username-form" onSubmit={handleSubmit}>
        <label htmlFor="set-new-username-form-username-input">New username</label>
        <input
          id="set-new-username-form-username-input"
          name="new_username"
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={31}
          value={username}
          onChange={(event) => {
            setUsername(event.target.value)
            setTakenUsername("")
          }}
        />
        <p id="set-new-username-form-message" aria-live="polite">
          {message}
        </p>
        <button id="set-new-username-form-submit-button" disabled={pending !== null}>
          Update username
        </button>
      </form>
      <div id="update-controls">
        <button
          id="remove-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleRemove}
        >
          Remove username
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleCancel}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
