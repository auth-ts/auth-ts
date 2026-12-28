import { InvalidEmailAddressUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient, getShownSessionId } from "../../lib/auth-client"
import { getEmailAddressUpdateErrorRedirect } from "../../lib/email-address-update"
import { getErrorMessage } from "../../lib/messages"
import { updatePasskeyUsername } from "../../lib/passkey-username"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_email_address_set_new_email_address.css?url"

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

  if (!emailAddressUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (emailAddressUpdateSession.newEmailAddress !== null) {
    redirectTo("/update-email-address/verify-new-email-address")
  }

  const user = await redirectOnError(auth.getUser(session.userId), ItemNotFoundError, "/sign-in")

  return {
    emailAddressUpdateSessionId: emailAddressUpdateSession.id,
    userEmailAddress: user.emailAddress
  }
})

export const Route = createFileRoute("/update-email-address/set-new-email-address")({
  head: () => ({
    meta: [{ title: "Set your new email address | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateEmailAddressSetNewEmailAddressPage
})

function UpdateEmailAddressSetNewEmailAddressPage() {
  const { emailAddressUpdateSessionId, userEmailAddress } = Route.useLoaderData()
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
    const newEmailAddress = new FormData(event.currentTarget).get("new_email_address")

    if (typeof newEmailAddress !== "string") {
      return
    }

    void run("submit", async () => {
      const result = await authClient.sendAction("set_email_address_update_new_email_address", {
        emailAddressUpdateSessionId,
        newEmailAddress
      })

      if (!result.ok && result.errorCode === "new_email_address_already_set") {
        await navigate({ to: "/update-email-address/verify-new-email-address" })
        return
      }

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/update-email-address/verify-new-email-address" })
    })
  }

  function handleRemove() {
    if (
      !confirm(
        `Are you sure you want to remove ${userEmailAddress} from your account? You won't be able to sign in or reset your password with it.`
      )
    ) {
      return
    }

    void run("remove", async () => {
      const sessionId = getShownSessionId()

      const result = await authClient.sendAction("set_email_address_update_new_email_address", {
        emailAddressUpdateSessionId,
        newEmailAddress: null
      })

      if (
        !result.ok &&
        (result.errorCode === "last_signin_method" || result.errorCode === "used_for_two_factor")
      ) {
        alert(getErrorMessage(result.errorCode))
        await navigate({ to: "/account" })
        return
      }

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      void updatePasskeyUsername(sessionId)
      await navigate({ to: "/account" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_email_address_update", {
        emailAddressUpdateSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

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
      <div id="update-controls">
        {userEmailAddress === null ? null : (
          <button
            id="remove-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleRemove}
          >
            Remove email address
          </button>
        )}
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
