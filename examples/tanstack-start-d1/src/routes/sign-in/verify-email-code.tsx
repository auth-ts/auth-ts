import { InvalidEmailCodeSigninSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie, normalizeEmailCode, setAuthSessionTokenCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_in_verify_email_code.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
  const [emailCodeSigninSession, emailCodeSigninSessionToken] = await redirectOnError(
    auth.validateRequestEmailCodeSigninSessionToken(getRequest()),
    InvalidEmailCodeSigninSessionTokenError,
    "/sign-in",
    "email_code_signin_session_token"
  )
  const userEmailAddress = await redirectOnError(
    auth.getEmailCodeSigninSessionUserEmailAddress(emailCodeSigninSession.id),
    ItemNotFoundError,
    "/sign-in",
    "email_code_signin_session_token"
  )
  return {
    emailCodeSigninSessionToken,
    userEmailAddress
  }
})

export const Route = createFileRoute("/sign-in/verify-email-code")({
  head: () => ({
    meta: [{ title: "Sign in with email code | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignInVerifyEmailCodePage
})

function SignInVerifyEmailCodePage() {
  const { emailCodeSigninSessionToken, userEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    deleteCookie("email_code_signin_session_token")
    alert("Your session has expired.")
    await navigate({ to: "/sign-in" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailCode = normalizeEmailCode(
      new FormData(event.currentTarget).get("email_code") as string
    )
    void run("verify", async () => {
      const result = await authClient.sendAction<{ authSessionToken: string }>(
        "verify_email_code_signin_email_code",
        {
          emailCodeSigninSessionToken,
          emailCode
        }
      )
      if (!result.ok) {
        if (result.errorCode === "invalid_email_code_signin_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      setAuthSessionTokenCookie(result.values.authSessionToken)
      deleteCookie("email_code_signin_session_token")
      await navigate({ to: "/account" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_email_code_signin", {
        emailCodeSigninSessionToken
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_email_code_signin_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      deleteCookie("email_code_signin_session_token")
      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      <h1>Sign in with email code</h1>
      <p>We sent a one-time code to {userEmailAddress}.</p>
      <form id="verify-email-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-email-code-form-email-code-input">Code</label>
        <input
          id="verify-email-code-form-email-code-input"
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
