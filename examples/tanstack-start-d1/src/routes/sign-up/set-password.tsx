import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie, setAuthSessionTokenCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up_set_password.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
  const [signupSession, signupSessionToken] = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )
  if (!signupSession.emailAddressVerified) {
    redirectTo("/sign-up/verify-email-address")
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    redirectTo("/sign-up/register-passkey/set-passkey-name")
  }
  return {
    signupSessionToken,
    signupEmailAddress: signupSession.emailAddress
  }
})

export const Route = createFileRoute("/sign-up/set-password")({
  head: () => ({
    meta: [{ title: "Set your password | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpSetPasswordPage
})

function SignUpSetPasswordPage() {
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
    const password = new FormData(event.currentTarget).get("password") as string
    void run("submit", async () => {
      const result = await authClient.sendAction<{ authSessionToken: string }>(
        "set_signup_password",
        {
          signupSessionToken,
          password
        }
      )
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      setAuthSessionTokenCookie(result.values.authSessionToken)
      deleteCookie("signup_session_token")
      await navigate({ to: "/account" })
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
      <h1>Set your password</h1>
      <p>
        Use a strong password between 10 and 100 characters long. It must only include standard
        characters and cannot begin or end with a space.
      </p>
      <form id="set-password-form" onSubmit={handleSubmit}>
        <input
          name="email_address"
          autoComplete="username"
          value={signupEmailAddress}
          readOnly
          hidden
        />
        <label htmlFor="set-password-form-password-input">Password</label>
        <input
          id="set-password-form-password-input"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <button id="set-password-form-submit-button" disabled={pending !== null}>
          Create account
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
