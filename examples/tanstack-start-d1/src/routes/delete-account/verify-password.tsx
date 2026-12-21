import { InvalidAccountDeletionSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/delete_account_verify_password.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [accountDeletionSession, accountDeletionSessionToken] = await redirectOnError(
    auth.validateRequestAccountDeletionSessionToken(getRequest()),
    InvalidAccountDeletionSessionTokenError,
    "/account",
    "account_deletion_session_token"
  )
  if (accountDeletionSession.authSessionId !== authSession.id) {
    redirectTo("/account", "account_deletion_session_token")
  }
  if (accountDeletionSession.identityVerified) {
    redirectTo("/delete-account/confirm")
  }
  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token",
    "account_deletion_session_token"
  )
  return {
    authSessionToken,
    accountDeletionSessionToken,
    userEmailAddress: user.emailAddress
  }
})

export const Route = createFileRoute("/delete-account/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: DeleteAccountVerifyPasswordPage
})

function DeleteAccountVerifyPasswordPage() {
  const { authSessionToken, accountDeletionSessionToken, userEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function deleteFlowCookies() {
    deleteCookie("account_deletion_session_token")
    deleteCookie("identity_verification_session_token")
  }

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_auth_session_token") {
      deleteCookie("auth_session_token")
      deleteFlowCookies()
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }
    if (
      errorCode === "invalid_account_deletion_session_token" ||
      errorCode === "session_mismatch"
    ) {
      deleteFlowCookies()
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }
    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string
    void run("submit", async () => {
      const result = await authClient.sendAction("verify_account_deletion_user_password", {
        authSessionToken,
        accountDeletionSessionToken,
        password
      })
      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }
      deleteCookie("identity_verification_session_token")
      await navigate({ to: "/delete-account/confirm" })
    })
  }

  return (
    <>
      <h1>Verify your password</h1>
      <form id="verify-password-form" onSubmit={handleSubmit}>
        <input
          name="email_address"
          autoComplete="username"
          value={userEmailAddress}
          hidden
          readOnly
        />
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
