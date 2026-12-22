import { InvalidPasswordResetTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient, setShownAuthSessionId } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/reset_password_set_new_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const { passwordResetSession } = await redirectOnError(
    auth.validateRequestPasswordResetToken(getRequest()),
    InvalidPasswordResetTokenError,
    "/reset-password",
    "password_reset_session_token"
  )

  if (!passwordResetSession.identityVerified) {
    redirectTo(
      passwordResetSession.emailCodeHash === null
        ? "/reset-password/verify-phone-code"
        : "/reset-password/verify-email-code"
    )
  }

  const user = await redirectOnError(
    auth.getUser(passwordResetSession.userId),
    ItemNotFoundError,
    "/reset-password",
    "password_reset_session_token"
  )

  if (user.twoFactorMethod !== null && !passwordResetSession.twoFactorVerified) {
    redirectTo("/verify-two-factor")
  }

  return {
    username: user.emailAddress ?? user.phoneNumber ?? ""
  }
})

export const Route = createFileRoute("/reset-password/set-new-password")({
  head: () => ({
    meta: [{ title: "Set your new password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ResetPasswordSetNewPasswordPage
})

function ResetPasswordSetNewPasswordPage() {
  const { username } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_password_reset_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/reset-password" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const newPassword = new FormData(event.currentTarget).get("new_password") as string

    void run("submit", async () => {
      const result = await authClient.sendAction("set_password_reset_new_password", {
        newPassword
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      // This signed in to the account whose password was reset.
      setShownAuthSessionId(undefined)

      if (confirm("Do you want to sign out of all devices?")) {
        const signOutResult = await authClient.sendAction("sign_out_all_devices")

        if (!signOutResult.ok) {
          return getErrorMessage(signOutResult.errorCode)
        }

        await navigate({ to: "/sign-in" })
        return
      }

      window.location.assign("/account")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_password_reset")

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/reset-password" })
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
        <input name="username" autoComplete="username" value={username} hidden readOnly />
        <label htmlFor="set-new-password-form-new-password-input">New password</label>
        <input
          id="set-new-password-form-new-password-input"
          name="new_password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <button id="set-new-password-form-submit-button" disabled={pending !== null}>
          Reset password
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
