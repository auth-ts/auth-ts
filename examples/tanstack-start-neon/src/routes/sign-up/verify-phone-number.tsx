import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up_verify_phone_number.css?url"

const loadPage = createServerFn().handler(async () => {
  const { signupSession } = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )

  if (signupSession.phoneNumber === null) {
    redirectTo("/sign-up/verify-email-address")
  }

  if (signupSession.phoneNumberVerified) {
    redirectTo("/sign-up/register-passkey")
  }

  return {
    signupSessionId: signupSession.id,
    signupPhoneNumber: signupSession.phoneNumber
  }
})

export const Route = createFileRoute("/sign-up/verify-phone-number")({
  head: () => ({
    meta: [{ title: "Verify your phone number | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpVerifyPhoneNumberPage
})

function SignUpVerifyPhoneNumberPage() {
  const { signupSessionId, signupPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    alert("Your session has expired.")
    await navigate({ to: "/sign-up" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const verificationCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("verification_code") as string
    )

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_signup_phone_number_verification_code", {
        signupSessionId,
        verificationCode
      })

      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }

        if (result.errorCode === "incorrect_verification_code") {
          return "Incorrect or expired verification code."
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-up/register-passkey" })
    })
  }

  function handleResend() {
    void run("resend", async () => {
      const result = await authClient.sendAction("send_signup_phone_number_verification_code", {
        signupSessionId
      })

      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      alert("We've sent you another text message.")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_signup", { signupSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-up" })
    })
  }

  return (
    <>
      <h1>Verify your phone number</h1>
      <p>
        We sent a 6-digit verification code to {signupPhoneNumber}. It may take up to 30 seconds to
        arrive.
      </p>
      <form id="verify-verification-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-verification-code-form-verification-code-input">
          Verification code
        </label>
        <input
          id="verify-verification-code-form-verification-code-input"
          name="verification_code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-verification-code-form-submit-button" disabled={pending !== null}>
          Verify phone number
        </button>
      </form>
      <div id="controls">
        <button
          id="resend-verification-code-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleResend}
        >
          Resend verification code
        </button>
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
