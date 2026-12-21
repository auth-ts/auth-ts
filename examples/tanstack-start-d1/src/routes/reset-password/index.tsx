import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { authClient } from "../../lib/auth-client"
import { setCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { useAction } from "../../lib/use-action"

export const Route = createFileRoute("/reset-password/")({
  head: () => ({
    meta: [{ title: "Reset your password | auth.ts example" }]
  }),
  component: ResetPasswordPage
})

function ResetPasswordPage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = new FormData(event.currentTarget).get("email_address") as string
    void run("submit", async () => {
      const result = await authClient.sendAction<{ passwordResetSessionToken: string }>(
        "start_password_reset",
        {
          emailAddress
        }
      )
      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }
      setCookie("password_reset_session_token", result.values.passwordResetSessionToken)
      await navigate({ to: "/reset-password/verify-email-code" })
    })
  }

  return (
    <>
      <h1>Reset your password</h1>
      <p>Enter your account email address and we'll email you a password reset code.</p>
      <form id="reset-password-form" onSubmit={handleSubmit}>
        <label htmlFor="reset-password-form-email-address-input">Email address (lowercase)</label>
        <input
          id="reset-password-form-email-address-input"
          name="email_address"
          type="email"
          autoComplete="username"
          required
          maxLength={100}
        />
        <button id="reset-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
    </>
  )
}
