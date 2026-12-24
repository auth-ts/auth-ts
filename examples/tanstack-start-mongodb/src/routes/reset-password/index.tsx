import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { getAccountIdentifier } from "../../lib/phone-number"
import { useAction } from "../../lib/use-action"

export const Route = createFileRoute("/reset-password/")({
  head: () => ({
    meta: [{ title: "Reset your password | auth.ts demo" }]
  }),
  component: ResetPasswordPage
})

function ResetPasswordPage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)
    const accountIdentifier = getAccountIdentifier(formData.get("identifier") as string)
    const rememberMe = formData.has("remember-me")

    void run("submit", async () => {
      const result = await authClient.sendAction("start_password_reset", {
        ...accountIdentifier,
        rememberMe
      })

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      await navigate({
        to:
          "phoneNumber" in accountIdentifier
            ? "/reset-password/verify-phone-code"
            : "/reset-password/verify-email-code"
      })
    })
  }

  return (
    <>
      <h1>Reset your password</h1>
      <p>
        Enter your account email address, phone number or username and we'll send you a password
        reset code.
      </p>
      <form id="reset-password-form" onSubmit={handleSubmit}>
        <label htmlFor="reset-password-form-identifier-input">
          Email address (lowercase), phone number (with country code) or username
        </label>
        <input
          id="reset-password-form-identifier-input"
          name="identifier"
          autoComplete="username"
          required
          maxLength={100}
        />
        <label className="remember-me">
          <input name="remember-me" type="checkbox" defaultChecked />
          Stay signed in
        </label>
        <button id="reset-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
    </>
  )
}
