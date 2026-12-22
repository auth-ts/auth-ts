import { InvalidPhoneNumberUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/confirm.css?url"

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

  if (!phoneNumberUpdateSession.removal) {
    redirectTo("/update-phone-number/set-new-phone-number")
  }

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  return { userPhoneNumber: user.phoneNumber }
})

export const Route = createFileRoute("/update-phone-number/confirm-removal")({
  head: () => ({
    meta: [{ title: "Remove your phone number | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePhoneNumberConfirmRemovalPage
})

function UpdatePhoneNumberConfirmRemovalPage() {
  const { userPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_phone_number_removal" | "cancel_phone_number_update") {
    void run(action, async () => {
      const result = await authClient.sendAction(action)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_phone_number_update_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        if (result.errorCode === "last_signin_method") {
          alert(getErrorMessage(result.errorCode))
          await navigate({ to: "/account" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Remove your phone number</h1>
      <p>
        Are you sure you want to remove {userPhoneNumber} from your account? You won't be able to
        sign in or reset your password with it.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_phone_number_removal")}
        >
          Remove phone number
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_phone_number_update")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
