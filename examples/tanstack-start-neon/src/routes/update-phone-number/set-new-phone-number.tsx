import { InvalidPhoneNumberUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient, getShownSessionId } from "../../lib/auth-client"
import { getPhoneNumberUpdateErrorRedirect } from "../../lib/phone-number-update"
import { getErrorMessage } from "../../lib/messages"
import { updatePasskeyUsername } from "../../lib/passkey-username"
import { normalizePhoneNumber } from "../../lib/phone-number"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_phone_number_set_new_phone_number.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { phoneNumberUpdateSession } = await redirectOnError(
    auth.validateRequestPhoneNumberUpdateSessionToken(getRequest()),
    InvalidPhoneNumberUpdateSessionTokenError,
    "/account",
    "phone_number_update_session_token"
  )

  if (phoneNumberUpdateSession.sessionId !== session.id) {
    redirectTo("/account", "phone_number_update_session_token")
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (phoneNumberUpdateSession.newPhoneNumber !== null) {
    redirectTo("/update-phone-number/verify-new-phone-number")
  }

  const user = await redirectOnError(auth.getUser(session.userId), ItemNotFoundError, "/sign-in")

  return {
    phoneNumberUpdateSessionId: phoneNumberUpdateSession.id,
    userPhoneNumber: user.phoneNumber
  }
})

export const Route = createFileRoute("/update-phone-number/set-new-phone-number")({
  head: () => ({
    meta: [{ title: "Set your new phone number | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePhoneNumberSetNewPhoneNumberPage
})

function UpdatePhoneNumberSetNewPhoneNumberPage() {
  const { phoneNumberUpdateSessionId, userPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getPhoneNumberUpdateErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const phoneNumber = new FormData(event.currentTarget).get("new_phone_number")

    if (typeof phoneNumber !== "string") {
      return
    }

    const newPhoneNumber = normalizePhoneNumber(phoneNumber)

    void run("submit", async () => {
      const result = await authClient.sendAction("set_phone_number_update_new_phone_number", {
        phoneNumberUpdateSessionId,
        newPhoneNumber
      })

      if (!result.ok && result.errorCode === "new_phone_number_already_set") {
        await navigate({ to: "/update-phone-number/verify-new-phone-number" })
        return
      }

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/update-phone-number/verify-new-phone-number" })
    })
  }

  function handleRemove() {
    if (
      !confirm(
        `Are you sure you want to remove ${userPhoneNumber} from your account? You won't be able to sign in or reset your password with it.`
      )
    ) {
      return
    }

    void run("remove", async () => {
      const sessionId = getShownSessionId()

      const result = await authClient.sendAction("set_phone_number_update_new_phone_number", {
        phoneNumberUpdateSessionId,
        newPhoneNumber: null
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
      const result = await authClient.sendAction("cancel_phone_number_update", {
        phoneNumberUpdateSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Set your new phone number</h1>
      <p>Include your country code, such as +1 415 555 0123.</p>
      <form id="set-new-phone-number-form" onSubmit={handleSubmit}>
        <label htmlFor="set-new-phone-number-form-new-phone-number-input">New phone number</label>
        <input
          id="set-new-phone-number-form-new-phone-number-input"
          name="new_phone_number"
          type="tel"
          required
          autoComplete="tel"
        />
        <button id="set-new-phone-number-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <div id="update-controls">
        {userPhoneNumber === null ? null : (
          <button
            id="remove-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleRemove}
          >
            Remove phone number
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
