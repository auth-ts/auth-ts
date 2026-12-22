import { InvalidEmailAddressUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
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

  const { emailAddressUpdateSession } = await redirectOnError(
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

  if (!emailAddressUpdateSession.removal) {
    redirectTo("/update-email-address/set-new-email-address")
  }

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  return { userEmailAddress: user.emailAddress }
})

export const Route = createFileRoute("/update-email-address/confirm-removal")({
  head: () => ({
    meta: [{ title: "Remove your email address | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateEmailAddressConfirmRemovalPage
})

function UpdateEmailAddressConfirmRemovalPage() {
  const { userEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_email_address_removal" | "cancel_email_address_update") {
    void run(action, async () => {
      const result = await authClient.sendAction(action)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_email_address_update_session_token" ||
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
      <h1>Remove your email address</h1>
      <p>
        Are you sure you want to remove {userEmailAddress} from your account? You won't be able to
        sign in or reset your password with it.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_email_address_removal")}
        >
          Remove email address
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_email_address_update")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
