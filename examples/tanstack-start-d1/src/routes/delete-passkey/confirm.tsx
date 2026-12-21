import { InvalidPasskeyDeletionSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/delete_passkey_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [passkeyDeletionSession, passkeyDeletionSessionToken] = await redirectOnError(
    auth.validateRequestPasskeyDeletionSessionToken(getRequest()),
    InvalidPasskeyDeletionSessionTokenError,
    "/account",
    "passkey_deletion_session_token"
  )
  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    redirectTo("/account", "passkey_deletion_session_token")
  }
  if (!passkeyDeletionSession.identityVerified) {
    redirectTo("/verify-identity")
  }
  const passkey = await redirectOnError(
    auth.getPasskey(passkeyDeletionSession.passkeyId),
    ItemNotFoundError,
    "/account",
    "passkey_deletion_session_token"
  )
  return {
    authSessionToken,
    passkeyDeletionSessionToken,
    passkeyName: passkey.name
  }
})

export const Route = createFileRoute("/delete-passkey/confirm")({
  head: () => ({
    meta: [{ title: "Delete a passkey | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: DeletePasskeyConfirmPage
})

function DeletePasskeyConfirmPage() {
  const { authSessionToken, passkeyDeletionSessionToken, passkeyName } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_passkey_deletion" | "cancel_passkey_deletion") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, {
        authSessionToken,
        passkeyDeletionSessionToken
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          deleteCookie("auth_session_token")
          deleteCookie("passkey_deletion_session_token")
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }
        if (
          result.errorCode === "invalid_passkey_deletion_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          deleteCookie("passkey_deletion_session_token")
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }
        return getErrorMessage(result.errorCode)
      }
      deleteCookie("passkey_deletion_session_token")
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Delete a passkey</h1>
      <p>
        Are you sure you want to delete passkey "{passkeyName}"? This action is permanent and cannot
        be undone.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_passkey_deletion")}
        >
          Delete passkey
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_passkey_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
