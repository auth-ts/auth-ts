import { InvalidPasswordResetTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { parsePasswordResetCode } from "../../lib/base"
import { getResetCodeErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/reset_password_verify_code.css?url"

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

  return { passwordResetSessionId: passwordResetSession.id }
})

export const Route = createFileRoute("/reset-password/verify-code")({
  head: () => ({
    meta: [{ title: "Verify password reset code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ResetPasswordVerifyCodePage
})

function ResetPasswordVerifyCodePage() {
  const { passwordResetSessionId } = Route.useLoaderData()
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

    return getResetCodeErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const code = parsePasswordResetCode(new FormData(event.currentTarget).get("code") as string)

    void run("submit", async () => {
      if (code === null) {
        return getResetCodeErrorMessage("incorrect_verification_code")
      }

      const result =
        "phoneCode" in code
          ? await authClient.sendAction("verify_password_reset_phone_code", {
              passwordResetSessionId,
              ...code
            })
          : await authClient.sendAction("verify_password_reset_email_code", {
              passwordResetSessionId,
              ...code
            })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/reset-password/set-new-password" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_password_reset", {
        passwordResetSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/reset-password" })
    })
  }

  return (
    <>
      <h1>Enter your reset code</h1>
      <p>
        Check your email or text messages. Email codes have 8 characters and text codes have 6
        digits.
      </p>
      <form id="verify-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-code-form-code-input">
          Password reset code (hyphens and spaces are optional)
        </label>
        <input
          id="verify-code-form-code-input"
          name="code"
          autoCapitalize="characters"
          spellCheck={false}
          autoComplete="one-time-code"
          required
        />
        <button id="verify-code-form-submit-button" disabled={pending !== null}>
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
