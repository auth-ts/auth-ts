import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up_set_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const { signupSession } = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    redirectTo("/sign-up/verify-email-address")
  }

  if (signupSession.passkeyWebauthnCredentialId !== null) {
    redirectTo("/sign-up/register-passkey/set-passkey-name")
  }

  return {
    signupSessionId: signupSession.id,
    username: signupSession.emailAddress ?? signupSession.phoneNumber ?? ""
  }
})

export const Route = createFileRoute("/sign-up/set-password")({
  head: () => ({
    meta: [{ title: "Set your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpSetPasswordPage
})

function SignUpSetPasswordPage() {
  const { signupSessionId, username } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    alert("Your session has expired.")
    await navigate({ to: "/sign-up" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string

    void run("submit", async () => {
      const result = await authClient.sendAction("set_signup_password", {
        signupSessionId,
        password
      })

      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      window.location.assign("/account")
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
      <h1>Set your password</h1>
      <p>
        Use a strong password between 10 and 100 characters long. It cannot begin or end with a
        space.
      </p>
      <form id="set-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} readOnly hidden />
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
