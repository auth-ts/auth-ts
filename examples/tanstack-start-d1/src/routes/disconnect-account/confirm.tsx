import { InvalidOAuthAccountDisconnectionSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { oauthProviderNames } from "../../lib/oauth"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/disconnect_account_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { oauthAccountDisconnectionSession } = await redirectOnError(
    auth.validateRequestOAuthAccountDisconnectionSessionToken(getRequest()),
    InvalidOAuthAccountDisconnectionSessionTokenError,
    "/account",
    "oauth_account_disconnection_session_token"
  )

  if (oauthAccountDisconnectionSession.sessionId !== session.id) {
    redirectTo("/account", "oauth_account_disconnection_session_token")
  }

  if (!oauthAccountDisconnectionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  const oauthAccount = await redirectOnError(
    auth.getOAuthAccount(oauthAccountDisconnectionSession.oauthAccountId),
    ItemNotFoundError,
    "/account",
    "oauth_account_disconnection_session_token"
  )

  return {
    oauthAccountDisconnectionSessionId: oauthAccountDisconnectionSession.id,
    providerName: oauthProviderNames[oauthAccount.provider],
    label: oauthAccount.label
  }
})

export const Route = createFileRoute("/disconnect-account/confirm")({
  head: () => ({
    meta: [{ title: "Disconnect an account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: DisconnectAccountConfirmPage
})

function DisconnectAccountConfirmPage() {
  const { oauthAccountDisconnectionSessionId, providerName, label } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(
    action: "confirm_oauth_account_disconnection" | "cancel_oauth_account_disconnection"
  ) {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { oauthAccountDisconnectionSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_oauth_account_disconnection_session_token" ||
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
      <h1>Disconnect an account</h1>
      <p>
        Are you sure you want to disconnect the {providerName} account "{label}"? If you sign in
        with it again and it has the same email address as your account, it will be connected again.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_oauth_account_disconnection")}
        >
          Disconnect account
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_oauth_account_disconnection")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
