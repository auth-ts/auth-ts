import { InvalidPasswordUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_password_set_new_password.css?url"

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

  const user = await auth.getUser(authSession.userId)

  if (!passwordUpdateSession.identityVerified) {
    redirectTo(
      passwordUpdateSession.initialPassword || user.twoFactorEnabled
        ? "/verify-identity"
        : "/update-password/verify-password"
    )
  }

  return {
    initialPassword: passwordUpdateSession.initialPassword,
    username: user.emailAddress ?? user.phoneNumber ?? user.displayUsername ?? ""
  }
})

export const Route = createFileRoute("/update-password/set-new-password")({
  head: () => ({
    meta: [{ title: "Set your new password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePasswordSetNewPasswordPage
})

function UpdatePasswordSetNewPasswordPage() {
  const { initialPassword, username } = Route.useLoaderData()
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

  async function offerToSignOutOfAllDevices(): Promise<string | void> {
    if (confirm("Do you want to sign out of all devices?")) {
      const result = await authClient.sendAction("sign_out_all_devices")

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-in" })
      return
    }

    await navigate({ to: "/account" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const newPassword = new FormData(event.currentTarget).get("new_password")

    if (typeof newPassword !== "string") {
      return
    }

    void run("submit", async () => {
      const result = await authClient.sendAction("set_password_update_new_password", {
        newPassword
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      return await offerToSignOutOfAllDevices()
    })
  }

  function handleRemove() {
    if (
      !confirm(
        "Are you sure you want to remove your password? You will need another way to sign in, and you can set a new password later."
      )
    ) {
      return
    }

    void run("remove", async () => {
      const result = await authClient.sendAction("set_password_update_new_password", {
        newPassword: null
      })

      if (!result.ok && result.errorCode === "last_signin_method") {
        alert(getErrorMessage(result.errorCode))
        await navigate({ to: "/account" })
        return
      }

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      return await offerToSignOutOfAllDevices()
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_password_update")

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>{initialPassword ? "Set your password" : "Set your new password"}</h1>
      <p>
        Use a strong password between 10 and 100 characters long. It cannot begin or end with a
        space.
      </p>
      <form id="set-new-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} readOnly hidden />
        <label htmlFor="set-new-password-form-password-input">
          {initialPassword ? "Password" : "New password"}
        </label>
        <input
          id="set-new-password-form-password-input"
          name="new_password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <button id="set-new-password-form-submit-button" disabled={pending !== null}>
          {initialPassword ? "Set password" : "Update password"}
        </button>
      </form>
      <div id="update-controls">
        {initialPassword ? null : (
          <button
            id="remove-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleRemove}
          >
            Remove password
          </button>
        )}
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
