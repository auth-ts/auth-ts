import { ItemNotFoundError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { useState } from "react"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { getErrorMessage } from "../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../lib/session"
import { useAction } from "../lib/use-action"
import { useUsernameAvailability } from "../lib/username"
import stylesheet from "../styles/set_username.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  if (user.username !== null) {
    redirectTo("/account")
  }
})

export const Route = createFileRoute("/set-username")({
  head: () => ({
    meta: [{ title: "Set your username | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SetUsernamePage
})

function SetUsernamePage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [username, setUsername] = useState("")
  const [takenUsername, setTakenUsername] = useState("")
  const message = useUsernameAvailability(username, null, takenUsername)

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    void run("submit", async () => {
      const result = await authClient.sendAction("set_username", { username })

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (result.errorCode === "username_already_used") {
          setTakenUsername(username)
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Set your username</h1>
      <form id="set-username-form" onSubmit={handleSubmit}>
        <label htmlFor="set-username-form-username-input">Username</label>
        <input
          id="set-username-form-username-input"
          name="username"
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
        <p id="set-username-form-message" aria-live="polite">
          {message}
        </p>
        <button id="set-username-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="cancel-link" to="/account" className="link-button">
        Cancel
      </Link>
    </>
  )
}
