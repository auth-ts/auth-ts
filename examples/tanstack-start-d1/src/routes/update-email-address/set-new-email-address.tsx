import { InvalidEmailAddressUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie } from "../../lib/base"
import { getEmailAddressUpdateErrorRedirect } from "../../lib/email-address-update"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_email_address_set_new_email_address.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [emailAddressUpdateSession, emailAddressUpdateSessionToken] = await redirectOnError(
    auth.validateRequestEmailAddressUpdateSessionToken(getRequest()),
    InvalidEmailAddressUpdateSessionTokenError,
    "/account",
    "email_address_update_session_token"
  )
  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "email_address_update_session_token")
  }
  if (!emailAddressUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }
  if (emailAddressUpdateSession.newEmailAddress !== null) {
    redirectTo("/update-email-address/verify-new-email-address")
  }
  return {
    authSessionToken,
    emailAddressUpdateSessionToken
  }
})

export const Route = createFileRoute("/update-email-address/set-new-email-address")({
  head: () => ({
    meta: [{ title: "Set your new email address | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateEmailAddressSetNewEmailAddressPage
})

function UpdateEmailAddressSetNewEmailAddressPage() {
  const { authSessionToken, emailAddressUpdateSessionToken } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getEmailAddressUpdateErrorRedirect(errorCode)
    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }
    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const newEmailAddress = new FormData(event.currentTarget).get("new_email_address") as string
    void run("submit", async () => {
      const result = await authClient.sendAction("set_email_address_update_new_email_address", {
        authSessionToken,
        emailAddressUpdateSessionToken,
        newEmailAddress
      })
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      await navigate({ to: "/update-email-address/verify-new-email-address" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_email_address_update", {
        authSessionToken,
        emailAddressUpdateSessionToken
      })
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("email_address_update_session_token")
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Set your new email address</h1>
      <p>The email address must be lowercase and no more than 100 characters long.</p>
      <form id="set-new-email-address-form" onSubmit={handleSubmit}>
        <label htmlFor="set-new-email-address-form-new-email-address-input">
          New email address
        </label>
        <input
          id="set-new-email-address-form-new-email-address-input"
          name="new_email_address"
          type="email"
          required
          maxLength={100}
        />
        <button id="set-new-email-address-form-submit-button" disabled={pending !== null}>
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
