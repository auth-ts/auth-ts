import { InvalidSessionDeletionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { SessionDetails, describeSession } from "../../lib/sessions"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_out_devices_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { sessionDeletionSession } = await redirectOnError(
    auth.validateRequestSessionDeletionSessionToken(getRequest()),
    InvalidSessionDeletionSessionTokenError,
    "/account",
    "session_deletion_session_token"
  )

  if (sessionDeletionSession.sessionId !== session.id) {
    redirectTo("/account", "session_deletion_session_token")
  }

  if (!sessionDeletionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (sessionDeletionSession.allOtherDevices) {
    return {
      sessionDeletionSessionId: sessionDeletionSession.id,
      targetSession: null
    }
  }

  const sessions = await auth.getUserSessions(session.userId)

  const targetSession = sessions.find(({ id }) => id === sessionDeletionSession.targetSessionId)

  if (targetSession === undefined) {
    return redirectTo("/account", "session_deletion_session_token")
  }

  return {
    sessionDeletionSessionId: sessionDeletionSession.id,
    targetSession: describeSession(targetSession)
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
  const { sessionDeletionSessionId, targetSession } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  function send(action: "confirm_session_deletion" | "cancel_session_deletion") {
    void run(action, async () => {
      const result = await authClient.sendAction(action, { sessionDeletionSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        if (
          result.errorCode === "invalid_session_deletion_session_token" ||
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
      <h1>{targetSession === null ? "Sign out of all other devices" : "Sign out a device"}</h1>
      {targetSession === null ? (
        <p>
          Are you sure you want to sign out of all other devices? You will stay signed in on this
          one. If you use two-step verification, other remembered devices will also be forgotten.
        </p>
      ) : (
        <>
          <p>Are you sure you want to sign out {targetSession.name}?</p>
          <SessionDetails session={targetSession} />
        </>
      )}
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_session_deletion")}
        >
          {targetSession === null ? "Sign out of all other devices" : "Sign out"}
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_session_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
