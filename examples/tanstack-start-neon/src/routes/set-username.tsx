import { ItemNotFoundError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { useEffect, useState } from "react"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { getErrorMessage } from "../lib/messages"
import { redirectOnError, requireAuthSession } from "../lib/session"
import { useAction } from "../lib/use-action"
import stylesheet from "../styles/set_username.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  return { currentUsername: user.username, currentDisplayUsername: user.displayUsername }
})

export const Route = createFileRoute("/set-username")({
  head: () => ({
    meta: [{ title: "Set your username | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SetUsernamePage
})

function SetUsernamePage() {
  const { currentUsername, currentDisplayUsername } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [username, setUsername] = useState(currentDisplayUsername ?? "")
  const [takenUsername, setTakenUsername] = useState("")
  const [message, setMessage] = useState("")

  useEffect(() => {
    setMessage("")

    if (username === "" || username.toLowerCase() === currentUsername) {
      return
    }

    if (username === takenUsername) {
      setMessage(getErrorMessage("username_already_used"))
      return
    }

    let outdated = false

    async function checkAvailability() {
      const result = await authClient.sendAction("check_username_availability", { username })

      if (outdated) {
        return
      }

      if (!result.ok) {
        setMessage(getErrorMessage(result.errorCode))
      } else if (result.values.available) {
        setMessage("This username is available.")
      } else {
        setMessage(getErrorMessage("username_already_used"))
      }
    }

    const timeout = setTimeout(() => void checkAvailability().catch(console.error), 300)

    return () => {
      outdated = true
      clearTimeout(timeout)
    }
  }, [username, currentUsername, takenUsername])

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
