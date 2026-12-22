import { InvalidTwoFactorDeletionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { twoFactorMethodNames } from "../../lib/two-factor"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { twoFactorDeletionSession } = await redirectOnError(
    auth.validateRequestTwoFactorDeletionSessionToken(getRequest()),
    InvalidTwoFactorDeletionSessionTokenError,
    "/account",
    "two_factor_deletion_session_token"
  )

  if (twoFactorDeletionSession.authSessionId !== authSession.id) {
    redirectTo("/account", "two_factor_deletion_session_token")
  }

  if (!twoFactorDeletionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  const { id, twoFactorMethod, lastTwoFactorMethod } = twoFactorDeletionSession
  return { twoFactorDeletionSessionId: id, twoFactorMethod, lastTwoFactorMethod }
})

export const Route = createFileRoute("/turn-off-two-factor/confirm")({
  head: () => ({
    meta: [{ title: "Remove a two-step verification method | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: TurnOffTwoFactorConfirmPage
})

function TurnOffTwoFactorConfirmPage() {
  const { twoFactorDeletionSessionId, twoFactorMethod, lastTwoFactorMethod } = Route.useLoaderData()

  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  function send(action: "confirm_two_factor_deletion" | "cancel_two_factor_deletion") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { twoFactorDeletionSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_two_factor_deletion_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        // Another tab may have chosen another method.
        if (result.errorCode === "conflict") {
          alert("This request has changed. Please check it again.")
          await router.invalidate()
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>
        {lastTwoFactorMethod
          ? "Turn off two-step verification"
          : `Remove ${twoFactorMethodNames[twoFactorMethod]}`}
      </h1>
      <p>
        {lastTwoFactorMethod
          ? `This is your last method (${twoFactorMethodNames[twoFactorMethod]}), so we will no longer ask for a code after your password. Anyone who gets your password can then sign in to your account.`
          : "You can no longer use it for two-step verification. Your other methods keep working."}
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_two_factor_deletion")}
        >
          {lastTwoFactorMethod ? "Turn off" : "Remove"}
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_two_factor_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
