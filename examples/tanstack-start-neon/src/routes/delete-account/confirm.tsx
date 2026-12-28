import { InvalidAccountDeletionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/delete_account_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { accountDeletionSession } = await redirectOnError(
    auth.validateRequestAccountDeletionSessionToken(getRequest()),
    InvalidAccountDeletionSessionTokenError,
    "/account",
    "account_deletion_session_token"
  )

  if (accountDeletionSession.sessionId !== session.id) {
    redirectTo("/account", "account_deletion_session_token")
  }

  if (!accountDeletionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  return { accountDeletionSessionId: accountDeletionSession.id }
})

export const Route = createFileRoute("/delete-account/confirm")({
  head: () => ({
    meta: [{ title: "Delete your account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: DeleteAccountConfirmPage
})

function DeleteAccountConfirmPage() {
  const { accountDeletionSessionId } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_account_deletion" | "cancel_account_deletion") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { accountDeletionSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_account_deletion_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      if (action === "confirm_account_deletion") {
        await navigate({ to: "/" })
        return
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Delete your account</h1>
      <p>
        Are you sure you want to delete your account? This action is permanent and cannot be undone.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_account_deletion")}
        >
          Delete account
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_account_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
