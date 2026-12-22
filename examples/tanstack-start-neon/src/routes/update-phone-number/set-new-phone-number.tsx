import { InvalidPhoneNumberUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getPhoneNumberUpdateErrorRedirect } from "../../lib/phone-number-update"
import { getErrorMessage } from "../../lib/messages"
import { normalizePhoneNumber } from "../../lib/phone-number"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_phone_number_set_new_phone_number.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { phoneNumberUpdateSession } = await redirectOnError(
    auth.validateRequestPhoneNumberUpdateSessionToken(getRequest()),
    InvalidPhoneNumberUpdateSessionTokenError,
    "/account",
    "phone_number_update_session_token"
  )

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "phone_number_update_session_token")
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (phoneNumberUpdateSession.removal) {
    redirectTo("/update-phone-number/confirm-removal")
  }

  if (phoneNumberUpdateSession.newPhoneNumber !== null) {
    redirectTo("/update-phone-number/verify-new-phone-number")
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

    const newPhoneNumber = normalizePhoneNumber(
      new FormData(event.currentTarget).get("new_phone_number") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("set_phone_number_update_new_phone_number", {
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

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_phone_number_update")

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
