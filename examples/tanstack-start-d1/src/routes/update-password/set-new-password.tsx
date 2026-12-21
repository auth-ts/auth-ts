import { InvalidPasswordUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_password_set_new_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [passwordUpdateSession, passwordUpdateSessionToken] = await redirectOnError(
    auth.validateRequestPasswordUpdateSessionToken(getRequest()),
    InvalidPasswordUpdateSessionTokenError,
    "/account",
    "password_update_session_token"
  )
  if (passwordUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "password_update_session_token")
  }
  if (!passwordUpdateSession.userIdentityVerified) {
    redirectTo("/update-password/verify-password")
  }
  return {
    authSessionToken,
    passwordUpdateSessionToken
  }
})

export const Route = createFileRoute("/update-password/set-new-password")({
  head: () => ({
    meta: [{ title: "Set your new password | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePasswordSetNewPasswordPage
})

function UpdatePasswordSetNewPasswordPage() {
  const { authSessionToken, passwordUpdateSessionToken } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_auth_session_token") {
      deleteCookie("auth_session_token")
      deleteCookie("password_update_session_token")
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }
    if (errorCode === "invalid_password_update_session_token") {
      deleteCookie("password_update_session_token")
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }
    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const newPassword = new FormData(event.currentTarget).get("new_password") as string
    void run("submit", async () => {
      const result = await authClient.sendAction("set_password_update_new_password", {
        authSessionToken,
        passwordUpdateSessionToken,
        newPassword
      })
      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }
      deleteCookie("password_update_session_token")
      if (confirm("Do you want to sign out of all devices?")) {
        const signOutResult = await authClient.sendAction("sign_out_all_devices", {
          authSessionToken
        })
        if (!signOutResult.ok) {
          return getErrorMessage(signOutResult.errorCode)
        }
        deleteCookie("auth_session_token")
        await navigate({ to: "/sign-in" })
        return
      }
      await navigate({ to: "/account" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_password_update", {
        authSessionToken,
        passwordUpdateSessionToken
      })
      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }
      deleteCookie("password_update_session_token")
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Set your new password</h1>
      <p>
        Use a strong password between 10 and 100 characters long. It must only include standard
        characters and cannot begin or end with a space.
      </p>
      <form id="set-new-password-form" onSubmit={handleSubmit}>
        <label htmlFor="set-new-password-form-password-input">New password</label>
        <input
          id="set-new-password-form-password-input"
          name="new_password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <button id="set-new-password-form-submit-button" disabled={pending !== null}>
          Update password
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
