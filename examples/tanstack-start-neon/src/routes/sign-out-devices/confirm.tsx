import { InvalidAuthSessionDeletionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { AuthSessionDetails, describeAuthSession } from "../../lib/auth-sessions"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_out_devices_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { authSessionDeletionSession } = await redirectOnError(
    auth.validateRequestAuthSessionDeletionSessionToken(getRequest()),
    InvalidAuthSessionDeletionSessionTokenError,
    "/account",
    "auth_session_deletion_session_token"
  )

  if (authSessionDeletionSession.authSessionId !== authSession.id) {
    redirectTo("/account", "auth_session_deletion_session_token")
  }

  if (!authSessionDeletionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (authSessionDeletionSession.allOtherDevices) {
    return {
      authSessionDeletionSessionId: authSessionDeletionSession.id,
      targetAuthSession: null
    }
  }

  const authSessions = await auth.getUserAuthSessions(authSession.userId)

  const targetAuthSession = authSessions.find(
    ({ id }) => id === authSessionDeletionSession.targetAuthSessionId
  )

  if (targetAuthSession === undefined) {
    return redirectTo("/account", "auth_session_deletion_session_token")
  }

  return {
    authSessionDeletionSessionId: authSessionDeletionSession.id,
    targetAuthSession: describeAuthSession(targetAuthSession)
  }
})

export const Route = createFileRoute("/sign-out-devices/confirm")({
  head: () => ({
    meta: [{ title: "Sign out devices | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignOutDevicesConfirmPage
})

function SignOutDevicesConfirmPage() {
  const { authSessionDeletionSessionId, targetAuthSession } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  function send(action: "confirm_auth_session_deletion" | "cancel_auth_session_deletion") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { authSessionDeletionSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_auth_session_deletion_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          alert("Your session has expired.")
          await navigate({ to: "/account" })
          return
        }

        // Another tab may have chosen something else.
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
      <h1>{targetAuthSession === null ? "Sign out of all other devices" : "Sign out a device"}</h1>
      {targetAuthSession === null ? (
        <p>
          Are you sure you want to sign out of all other devices? You will stay signed in on this
          one. If you use two-step verification, other remembered devices will also be forgotten.
        </p>
      ) : (
        <>
          <p>Are you sure you want to sign out {targetAuthSession.name}?</p>
          <AuthSessionDetails authSession={targetAuthSession} />
        </>
      )}
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_auth_session_deletion")}
        >
          {targetAuthSession === null ? "Sign out of all other devices" : "Sign out"}
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_auth_session_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
