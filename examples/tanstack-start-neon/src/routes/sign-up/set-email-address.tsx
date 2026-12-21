import { InvalidOAuthSigninSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up_set_email_address.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()

  const { oauthSigninSession } = await redirectOnError(
    auth.validateRequestOAuthSigninSessionToken(getRequest()),
    InvalidOAuthSigninSessionTokenError,
    "/sign-in",
    "oauth_signin_session_token"
  )

  if (oauthSigninSession.providerUserId === null) {
    redirectTo("/sign-in")
  }
})

export const Route = createFileRoute("/sign-up/set-email-address")({
  head: () => ({
    meta: [{ title: "Set your email address | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpSetEmailAddressPage
})

function SignUpSetEmailAddressPage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    alert("Your session has expired.")
    await navigate({ to: "/sign-in" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailAddress = new FormData(event.currentTarget).get("email_address") as string

    void run("submit", async () => {
      const result = await authClient.sendAction("set_oauth_signin_email_address", {
        emailAddress
      })

      if (!result.ok) {
        if (
          result.errorCode === "invalid_oauth_signin_session_token" ||
          result.errorCode === "oauth_account_not_set"
        ) {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-up/verify-email-address" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_oauth_signin")

      if (!result.ok) {
        if (result.errorCode === "invalid_oauth_signin_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      <h1>Set your email address</h1>
      <p>The email address must be lowercase and no more than 100 characters long.</p>
      <form id="set-email-address-form" onSubmit={handleSubmit}>
        <label htmlFor="set-email-address-form-email-address-input">Email address</label>
        <input
          id="set-email-address-form-email-address-input"
          name="email_address"
          type="email"
          required
          maxLength={100}
        />
        <button id="set-email-address-form-submit-button" disabled={pending !== null}>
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
