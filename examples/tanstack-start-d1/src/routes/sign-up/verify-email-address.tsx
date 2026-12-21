import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie, normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up_verify_email_address.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
  const [signupSession, signupSessionToken] = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )
  if (signupSession.emailAddressVerified) {
    redirectTo("/sign-up/register-passkey")
  }
  return {
    signupSessionToken,
    signupEmailAddress: signupSession.emailAddress
  }
})

export const Route = createFileRoute("/sign-up/verify-email-address")({
  head: () => ({
    meta: [{ title: "Verify your email address | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpVerifyEmailAddressPage
})

function SignUpVerifyEmailAddressPage() {
  const { signupSessionToken, signupEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    deleteCookie("signup_session_token")
    alert("Your session has expired.")
    await navigate({ to: "/sign-up" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const verificationCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("verification_code") as string
    )
    void run("verify", async () => {
      const result = await authClient.sendAction("verify_signup_email_address_verification_code", {
        signupSessionToken,
        verificationCode
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      await navigate({ to: "/sign-up/register-passkey" })
    })
  }

  function handleResend() {
    void run("resend", async () => {
      const result = await authClient.sendAction("send_signup_email_address_verification_code", {
        signupSessionToken
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      alert("We've sent another email to your inbox.")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_signup", { signupSessionToken })
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      deleteCookie("signup_session_token")
      await navigate({ to: "/sign-up" })
    })
  }

  return (
    <>
      <h1>Verify your email address</h1>
      <p>
        We sent an 8-digit verification code to {signupEmailAddress}. It may take up to 30 seconds
        to arrive. Check your spam or junk folder if you don't see it.
      </p>
      <form id="verify-verification-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-verification-code-form-verification-code-input">
          Verification code (hyphens and spaces are optional)
        </label>
        <input
          id="verify-verification-code-form-verification-code-input"
          name="verification_code"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-verification-code-form-submit-button" disabled={pending !== null}>
          Verify email address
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
