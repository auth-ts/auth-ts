import { InvalidPasswordResetTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeEmailCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/reset_password_verify_email_code.css?url"

const loadPage = createServerFn().handler(async () => {
  const { passwordResetSession } = await redirectOnError(
    auth.validateRequestPasswordResetToken(getRequest()),
    InvalidPasswordResetTokenError,
    "/reset-password",
    "password_reset_session_token"
  )

  if (passwordResetSession.identityVerified) {
    redirectTo("/reset-password/set-new-password")
  }

  if (passwordResetSession.emailCodeHash === null) {
    redirectTo("/reset-password/verify-phone-code")
  }

  if (passwordResetSession.startedWithUsername) {
    return { userEmailAddress: null }
  }

  const userEmailAddress = await redirectOnError(
    auth.getPasswordResetUserEmailAddress(passwordResetSession.id),
    ItemNotFoundError,
    "/reset-password",
    "password_reset_session_token"
  )

  return {
    userEmailAddress
  }
})

export const Route = createFileRoute("/reset-password/verify-email-code")({
  head: () => ({
    meta: [{ title: "Verify email code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ResetPasswordVerifyEmailCodePage
})

function ResetPasswordVerifyEmailCodePage() {
  const { userEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_password_reset_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/reset-password" })
      return
    }

    if (errorCode === "two_factor_required") {
      await navigate({ to: "/verify-two-factor" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const emailCode = normalizeEmailCode(
      new FormData(event.currentTarget).get("email_code") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_password_reset_email_code", {
        emailCode
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/reset-password/set-new-password" })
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
      <h1>Verify email code</h1>
      <p>
        We sent an 8-digit code to {userEmailAddress ?? "the email address on your account"}. It may
        take up to 30 seconds to arrive. Check your spam or junk folder if you don't see it.
      </p>
      <form id="verify-email-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-email-code-form-code-input">
          Password reset code (hyphens and spaces are optional)
        </label>
        <input
          id="verify-email-code-form-code-input"
          name="email_code"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-email-code-form-submit-button" disabled={pending !== null}>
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
