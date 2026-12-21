import { ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { deleteCookie, setCookie } from "../lib/base"
import { getErrorMessage } from "../lib/messages"
import { redirectOnError, requireAuthSession } from "../lib/session"
import { useAction } from "../lib/use-action"
import stylesheet from "../styles/account.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )
  const passkeys = await auth.getUserPasskeys(user.id)
  return {
    authSessionToken,
    userId: user.id,
    userEmailAddress: user.emailAddress,
    userPasswordSet: user.passwordHash !== null,
    passkeys: passkeys.map((passkey) => ({ id: passkey.id, name: passkey.name })),
    passkeyRegistrationAvailable: passkeys.length < 10
  }
})

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [{ title: "My account | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: AccountPage
})

type FlowTokens = { identityVerificationSessionToken: string } & Record<string, string>

function AccountPage() {
  const {
    authSessionToken,
    userId,
    userEmailAddress,
    userPasswordSet,
    passkeys,
    passkeyRegistrationAvailable
  } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    deleteCookie("auth_session_token")
    alert("Your session has expired.")
    await navigate({ to: "/sign-in" })
  }

  function startFlow(
    name: string,
    action: string,
    values: object,
    cookieName: string,
    tokenKey: string
  ) {
    void run(name, async () => {
      const result = await authClient.sendAction<FlowTokens>(action, {
        authSessionToken,
        ...values
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      setCookie(cookieName, result.values[tokenKey]!)
      setCookie(
        "identity_verification_session_token",
        result.values.identityVerificationSessionToken
      )
      await navigate({ to: "/verify-identity" })
    })
  }

  function handleUpdatePassword() {
    void run("update-password", async () => {
      const result = await authClient.sendAction<{ passwordUpdateSessionToken: string }>(
        "start_password_update",
        { authSessionToken }
      )
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      setCookie("password_update_session_token", result.values.passwordUpdateSessionToken)
      await navigate({ to: "/update-password/verify-password" })
    })
  }

  function signOut(name: string, action: string) {
    if (name === "sign-out-all" && !confirm("Do you want to sign out of all devices?")) {
      return
    }
    void run(name, async () => {
      const result = await authClient.sendAction(action, { authSessionToken })
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }
        return getErrorMessage(result.errorCode)
      }
      deleteCookie("auth_session_token")
      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      <h1>My account</h1>
      <section>
        <h2>Account information</h2>
        <p id="account-info-user-id">User ID: {userId}</p>
        <p id="account-info-email-address">Email address: {userEmailAddress}</p>
        <button
          id="update-email-address-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() =>
            startFlow(
              "update-email-address",
              "start_email_address_update",
              {},
              "email_address_update_session_token",
              "emailAddressUpdateSessionToken"
            )
          }
        >
          Update email address
        </button>
      </section>
      {userPasswordSet ? (
        <section>
          <h2>Update password</h2>
          <button
            id="update-password-button"
            className="block-button"
            disabled={pending !== null}
            onClick={handleUpdatePassword}
          >
            Update password
          </button>
        </section>
      ) : null}
      <section>
        <h2>Passkeys</h2>
        <p id="passkeys-description">
          Passkeys are secure login credentials stored on your device, password manager, or security
          key that allow you to sign in using your device PIN or biometrics.
        </p>
        {passkeys.length > 0 ? (
          <ul id="passkeys-list">
            {passkeys.map((passkey) => (
              <li key={passkey.id}>
                <p>{passkey.name}</p>
                <button
                  className="delete-passkey-button link-button"
                  disabled={pending !== null}
                  onClick={() =>
                    startFlow(
                      passkey.id,
                      "start_passkey_deletion",
                      { passkeyId: passkey.id },
                      "passkey_deletion_session_token",
                      "passkeyDeletionSessionToken"
                    )
                  }
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {passkeyRegistrationAvailable ? (
          <button
            id="register-passkey-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() =>
              startFlow(
                "register-passkey",
                "start_passkey_registration",
                {},
                "passkey_registration_session_token",
                "passkeyRegistrationSessionToken"
              )
            }
          >
            Register passkey
          </button>
        ) : null}
      </section>
      <section>
        <h2>Sign out</h2>
        <div id="sign-out-controls">
          <button
            id="sign-out-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() => signOut("sign-out", "sign_out")}
          >
            Sign out
          </button>
          <button
            id="sign-out-all-devices-button"
            className="link-button"
            disabled={pending !== null}
            onClick={() => signOut("sign-out-all", "sign_out_all_devices")}
          >
            Sign out of all devices
          </button>
        </div>
      </section>
      <section>
        <h2>Delete your account</h2>
        <p id="delete-account-description">
          Deleting your account will permanently remove all your data. Some logs (including your IP
          address and email address) may be retained for up to 90 days.
        </p>
        <button
          id="delete-account-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() =>
            startFlow(
              "delete-account",
              "start_account_deletion",
              {},
              "account_deletion_session_token",
              "accountDeletionSessionToken"
            )
          }
        >
          Delete account
        </button>
      </section>
    </>
  )
}
