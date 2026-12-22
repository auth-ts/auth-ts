import { InvalidPasswordResetTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/reset_password_verify_phone_code.css?url"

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

  if (passwordResetSession.phoneCodeHash === null) {
    redirectTo("/reset-password/verify-email-code")
  }

  if (passwordResetSession.startedWithUsername) {
    return { userPhoneNumber: null }
  }

  const userPhoneNumber = await redirectOnError(
    auth.getPasswordResetUserPhoneNumber(passwordResetSession.id),
    ItemNotFoundError,
    "/reset-password",
    "password_reset_session_token"
  )

  return {
    userPhoneNumber
  }
})

export const Route = createFileRoute("/reset-password/verify-phone-code")({
  head: () => ({
    meta: [{ title: "Verify text message code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ResetPasswordVerifyPhoneCodePage
})

function ResetPasswordVerifyPhoneCodePage() {
  const { userPhoneNumber } = Route.useLoaderData()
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

    const phoneCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("phone_code") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_password_reset_phone_code", {
        phoneCode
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
      <h1>Verify text message code</h1>
      <p>
        We sent a 6-digit code to {userPhoneNumber ?? "the phone number on your account"}. It may
        take up to 30 seconds to arrive.
      </p>
      <form id="verify-phone-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-phone-code-form-code-input">Password reset code</label>
        <input
          id="verify-phone-code-form-code-input"
          name="phone_code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-phone-code-form-submit-button" disabled={pending !== null}>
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
