import { InvalidEmailAddressUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getEmailAddressUpdateErrorRedirect } from "../../lib/email-address-update"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_email_address_verify_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { emailAddressUpdateSession } = await redirectOnError(
    auth.validateRequestEmailAddressUpdateSessionToken(getRequest()),
    InvalidEmailAddressUpdateSessionTokenError,
    "/account",
    "email_address_update_session_token"
  )

  if (emailAddressUpdateSession.sessionId !== session.id) {
    redirectTo("/account", "email_address_update_session_token")
  }

  if (emailAddressUpdateSession.identityVerified) {
    redirectTo("/update-email-address/set-new-email-address")
  }

  const user = await redirectOnError(auth.getUser(session.userId), ItemNotFoundError, "/sign-in")

  return {
    emailAddressUpdateSessionId: emailAddressUpdateSession.id,
    username: user.emailAddress ?? user.phoneNumber ?? ""
  }
})

export const Route = createFileRoute("/update-email-address/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateEmailAddressVerifyPasswordPage
})

function UpdateEmailAddressVerifyPasswordPage() {
  const { emailAddressUpdateSessionId, username } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_email_address_update_user_password", {
        emailAddressUpdateSessionId,
        password
      })

      if (!result.ok) {
        const redirect = getEmailAddressUpdateErrorRedirect(result.errorCode)

        if (redirect !== null) {
          await navigate({ to: redirect })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/update-email-address/set-new-email-address" })
    })
  }

  return (
    <>
      <h1>Verify your password</h1>
      <form id="verify-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} hidden readOnly />
        <label htmlFor="verify-password-form-password-input">Password</label>
        <input
          id="verify-password-form-password-input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button id="verify-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="cancel-button"
        className="link-button"
        disabled={pending !== null}
        onClick={() => navigate({ to: "/verify-identity" })}
      >
        Cancel
      </button>
    </>
  )
}
