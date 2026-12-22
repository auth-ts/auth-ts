import { InvalidApplicationActionSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/export_data_verify_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { applicationActionSession } = await redirectOnError(
    auth.validateRequestApplicationActionSessionToken(getRequest()),
    InvalidApplicationActionSessionTokenError,
    "/account",
    "application_action_session_token"
  )

  if (
    applicationActionSession.authSessionId !== authSession.id ||
    applicationActionSession.action !== "export_data"
  ) {
    redirectTo("/account", "application_action_session_token")
  }

  if (applicationActionSession.identityVerified) {
    redirectTo("/export-data/confirm")
  }

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token",
    "application_action_session_token"
  )

  return {
    operationId: applicationActionSession.operationId,
    username: user.emailAddress ?? user.phoneNumber ?? ""
  }
})

export const Route = createFileRoute("/export-data/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ExportDataVerifyPasswordPage
})

function ExportDataVerifyPasswordPage() {
  const { operationId, username } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_auth_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (
      errorCode === "invalid_application_action_session_token" ||
      errorCode === "session_mismatch"
    ) {
      alert("This request has expired. Please start again.")
      await navigate({ to: "/account" })
      return
    }

    // Another tab may have started a new one.
    if (errorCode === "conflict") {
      alert("This request has changed. Please check it again.")
      await router.invalidate()
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_application_action_user_password", {
        operationId,
        password
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/export-data/confirm" })
    })
  }

  return (
    <>
      <h1>Verify your password</h1>
      <form id="verify-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} hidden readOnly />
        <label htmlFor="verify-password-form-password-input">Password</label>
        <input
          id="verify-password-form-password-input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button id="verify-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="cancel-button"
        className="link-button"
        disabled={pending !== null}
        onClick={() => navigate({ to: "/verify-identity" })}
      >
        Cancel
      </button>
    </>
  )
}
