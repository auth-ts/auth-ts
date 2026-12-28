import { InvalidPasskeyOnlyUpdateSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { oauthProviderNames } from "../../lib/oauth"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/passkey_only_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { passkeyOnlyUpdateSession } = await redirectOnError(
    auth.validateRequestPasskeyOnlyUpdateSessionToken(getRequest()),
    InvalidPasskeyOnlyUpdateSessionTokenError,
    "/account",
    "passkey_only_update_session_token"
  )

  if (passkeyOnlyUpdateSession.sessionId !== session.id) {
    redirectTo("/account", "passkey_only_update_session_token")
  }

  if (!passkeyOnlyUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  const user = await redirectOnError(auth.getUser(session.userId), ItemNotFoundError, "/sign-in")

  const oauthAccounts = await auth.getUserOAuthAccounts(user.id)
  const providerNames = new Set(oauthAccounts.map(({ provider }) => oauthProviderNames[provider]))

  return {
    passkeyOnlyUpdateSessionId: passkeyOnlyUpdateSession.id,
    passkeyOnly: passkeyOnlyUpdateSession.passkeyOnly,
    passkeyCount: await auth.getUserPasskeyCount(user.id),
    signinMethods: [
      ...(user.emailAddress !== null ? ["Email code"] : []),
      ...(user.phoneNumber !== null ? ["Text message code"] : []),
      ...providerNames
    ]
  }
})

export const Route = createFileRoute("/passkey-only/confirm")({
  head: () => ({
    meta: [{ title: "Passkey-only sign-in | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: PasskeyOnlyConfirmPage
})

function PasskeyOnlyConfirmPage() {
  const { passkeyOnlyUpdateSessionId, passkeyOnly, passkeyCount, signinMethods } =
    Route.useLoaderData()

  const navigate = useNavigate()
  const { pending, run } = useAction()

  function send(action: "confirm_passkey_only_update" | "cancel_passkey_only_update") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { passkeyOnlyUpdateSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_passkey_only_update_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        if (
          result.errorCode === "passkey_not_found" ||
          result.errorCode === "recovery_codes_not_set"
        ) {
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
      <h1>{passkeyOnly ? "Turn on passkey-only sign-in" : "Turn off passkey-only sign-in"}</h1>
      {passkeyOnly ? (
        <>
          <p>
            You will only be able to sign in with your passkeys. Password sign-in will be off. If
            you lose them, you will need one of your recovery codes. If you lose those too, you
            can't get back into your account.
          </p>
          {passkeyCount === 1 ? (
            <p>
              You only have one passkey. We recommend registering another one on a different device
              first.
            </p>
          ) : null}
        </>
      ) : (
        <p>
          You will be able to sign in without a passkey again, including with a password if you use
          one.
        </p>
      )}
      {signinMethods.length > 0 ? (
        <>
          <p>{passkeyOnly ? "These will stop working:" : "These will work again:"}</p>
          <ul id="signin-methods-list">
            {signinMethods.map((signinMethod) => (
              <li key={signinMethod}>{signinMethod}</li>
            ))}
          </ul>
        </>
      ) : null}
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_passkey_only_update")}
        >
          {passkeyOnly ? "Turn on" : "Turn off"}
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_passkey_only_update")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
