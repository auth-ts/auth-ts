import { InvalidOAuthAccountConnectionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { oauthProviderNames } from "../../lib/oauth"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/connect_account_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { oauthAccountConnectionSession } = await redirectOnError(
    auth.validateRequestOAuthAccountConnectionSessionToken(getRequest()),
    InvalidOAuthAccountConnectionSessionTokenError,
    "/account",
    "oauth_account_connection_session_token"
  )

  if (oauthAccountConnectionSession.sessionId !== session.id) {
    redirectTo("/account", "oauth_account_connection_session_token")
  }

  if (!oauthAccountConnectionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  return {
    oauthAccountConnectionSessionId: oauthAccountConnectionSession.id,
    providerName: oauthProviderNames[oauthAccountConnectionSession.provider]
  }
})

export const Route = createFileRoute("/connect-account/confirm")({
  head: () => ({
    meta: [{ title: "Connect an account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ConnectAccountConfirmPage
})

function ConnectAccountConfirmPage() {
  const { oauthAccountConnectionSessionId, providerName } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (
      errorCode === "invalid_oauth_account_connection_session_token" ||
      errorCode === "session_mismatch"
    ) {
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleContinue() {
    void run("continue", async () => {
      const result = await authClient.sendAction(
        "issue_oauth_account_connection_authorization_url",
        { oauthAccountConnectionSessionId }
      )

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      window.location.href = result.values.authorizationURL
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_oauth_account_connection", {
        oauthAccountConnectionSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Connect an account</h1>
      <p>You will be sent to {providerName} to choose the account.</p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleContinue}
        >
          Continue
        </button>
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
