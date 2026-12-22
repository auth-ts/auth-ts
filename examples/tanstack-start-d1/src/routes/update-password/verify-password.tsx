import { InvalidPasswordUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_password_verify_password.css?url"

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

  if (passwordUpdateSession.identityVerified) {
    redirectTo("/update-password/set-new-password")
  }

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token",
    "password_update_session_token"
  )

  return {
    username: user.emailAddress ?? user.phoneNumber ?? user.username ?? "",
    removal: passwordUpdateSession.removal
  }
})

export const Route = createFileRoute("/update-password/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePasswordVerifyPasswordPage
})

function UpdatePasswordVerifyPasswordPage() {
  const { username, removal } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_auth_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (errorCode === "invalid_password_update_session_token") {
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
      const result = await authClient.sendAction("verify_password_update_user_password", {
        password
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/update-password/set-new-password" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      if (removal) {
        await navigate({ to: "/verify-identity" })
        return
      }

      const result = await authClient.sendAction("cancel_password_update")

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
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
        onClick={handleCancel}
      >
        Cancel
      </button>
    </>
  )
}
