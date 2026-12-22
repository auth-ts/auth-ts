import type { ActionInput } from "@auth-ts/auth/client"
import { Display, Smartphone } from "@gravity-ui/icons"
import { ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { AuthSessionDetails, describeAuthSession } from "../lib/auth-sessions"
import { canSendCodes } from "../lib/codes"
import { getErrorMessage } from "../lib/messages"
import {
  getEnabledOAuthProviders,
  oauthProviderNames,
  useErrorAlert,
  validateErrorSearch
} from "../lib/oauth"
import { redirectOnError, requireAuthSession } from "../lib/session"
import { useAction } from "../lib/use-action"
import stylesheet from "../styles/account.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in",
    "auth_session_token"
  )

  const passkeys = await auth.getUserPasskeys(user.id)
  const oauthAccounts = await auth.getUserOAuthAccounts(user.id)
  const authSessions = await auth.getUserAuthSessions(user.id)

  return {
    userId: user.id,
    userEmailAddress: user.emailAddress,
    userPhoneNumber: user.phoneNumber,
    userDisplayUsername: user.displayUsername,
    userPasswordSet: user.passwordHash !== null,
    passkeys: passkeys.map((passkey) => ({ id: passkey.id, name: passkey.name })),
    passkeyRegistrationAvailable: passkeys.length < 10,
    oauthAccounts: oauthAccounts.map(({ id, provider, label }) => ({ id, provider, label })),
    oauthProviders: getEnabledOAuthProviders(),
    authSessions: authSessions.map((userAuthSession) => ({
      ...describeAuthSession(userAuthSession),
      current: userAuthSession.id === authSession.id
    }))
  }
})

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [{ title: "My account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateErrorSearch,
  loader: () => loadPage(),
  component: AccountPage
})

function AccountPage() {
  const {
    userId,
    userEmailAddress,
    userPhoneNumber,
    userDisplayUsername,
    userPasswordSet,
    passkeys,
    passkeyRegistrationAvailable,
    oauthAccounts,
    oauthProviders,
    authSessions
  } = Route.useLoaderData()

  const { error } = Route.useSearch()
  useErrorAlert(error)

  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    alert("Your session has expired.")
    await navigate({ to: "/sign-in" })
  }

  function startFlow<
    A extends
      | "start_email_address_update"
      | "start_phone_number_update"
      | "start_passkey_registration"
      | "start_passkey_deletion"
      | "start_oauth_account_connection"
      | "start_oauth_account_disconnection"
      | "start_auth_session_deletion"
      | "start_account_deletion"
  >(name: string, action: A, values: ActionInput<A>) {
    void run(name, async () => {
      const result = await authClient.sendAction(action, values)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/verify-identity" })
    })
  }

  function handleUpdatePassword() {
    void run("update-password", async () => {
      const result = await authClient.sendAction("start_password_update")

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/update-password/verify-password" })
    })
  }

  function signOut(name: string, action: "sign_out" | "sign_out_all_devices") {
    if (name === "sign-out-all" && !confirm("Do you want to sign out of all devices?")) {
      return
    }

    void run(name, async () => {
      const result = await authClient.sendAction(action)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      <h1>My account</h1>
      <section>
        <h2>Account information</h2>
        <p id="account-info-user-id">User ID: {userId}</p>
        <p id="account-info-email-address">Email address: {userEmailAddress ?? "None"}</p>
        {canSendCodes ? (
          <>
            <button
              id="update-email-address-button"
              className="block-button"
              disabled={pending !== null}
              onClick={() => startFlow("update-email-address", "start_email_address_update", {})}
            >
              {userEmailAddress === null ? "Add email address" : "Update email address"}
            </button>
            <p id="account-info-phone-number">Phone number: {userPhoneNumber ?? "None"}</p>
            <button
              id="update-phone-number-button"
              className="block-button"
              disabled={pending !== null}
              onClick={() => startFlow("update-phone-number", "start_phone_number_update", {})}
            >
              {userPhoneNumber === null ? "Add phone number" : "Update phone number"}
            </button>
          </>
        ) : null}
        <p id="account-info-username">Username: {userDisplayUsername ?? "None"}</p>
        <button
          id="set-username-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => void navigate({ to: "/set-username" })}
        >
          {userDisplayUsername === null ? "Choose username" : "Update username"}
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
                    startFlow(passkey.id, "start_passkey_deletion", {
                      passkeyId: passkey.id
                    })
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
            onClick={() => startFlow("register-passkey", "start_passkey_registration", {})}
          >
            Register passkey
          </button>
        ) : null}
      </section>
      {oauthAccounts.length > 0 || oauthProviders.length > 0 ? (
        <section>
          <h2>Connected accounts</h2>
          <p id="oauth-accounts-description">
            Connected accounts allow you to sign in with another service.
          </p>
          {oauthAccounts.length > 0 ? (
            <ul id="oauth-accounts-list">
              {oauthAccounts.map((oauthAccount) => (
                <li key={oauthAccount.id}>
                  <p>
                    {oauthProviderNames[oauthAccount.provider]}: {oauthAccount.label}
                  </p>
                  <button
                    className="link-button"
                    disabled={pending !== null}
                    onClick={() =>
                      startFlow(oauthAccount.id, "start_oauth_account_disconnection", {
                        oauthAccountId: oauthAccount.id
                      })
                    }
                  >
                    Disconnect
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div id="connect-account-controls">
            {oauthProviders.map((provider) => (
              <button
                key={provider}
                className="block-button"
                disabled={pending !== null}
                onClick={() =>
                  startFlow(provider, "start_oauth_account_connection", {
                    provider,
                    redirectURL: "/account",
                    errorURL: "/account"
                  })
                }
              >
                Connect {oauthProviderNames[provider]}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section>
        <h2>Active sessions</h2>
        <p id="auth-sessions-description">
          These are the browsers signed in to your account. Each sign-in is listed separately, so
          the same device can appear more than once.
        </p>
        <ul id="auth-sessions-list">
          {authSessions.map((authSession) => {
            const Icon = authSession.mobile ? Smartphone : Display

            return (
              <li key={authSession.id}>
                <Icon aria-hidden="true" />
                <div>
                  <p>
                    {authSession.name}
                    {authSession.current ? (
                      <span className="current-auth-session"> This device</span>
                    ) : null}
                  </p>
                  <AuthSessionDetails authSession={authSession} />
                </div>
                {authSession.current ? null : (
                  <button
                    className="link-button"
                    aria-label={`Sign out ${authSession.name}`}
                    disabled={pending !== null}
                    onClick={() =>
                      startFlow(authSession.id, "start_auth_session_deletion", {
                        authSessionId: authSession.id
                      })
                    }
                  >
                    Sign out
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        {authSessions.length > 1 ? (
          <button
            id="sign-out-other-devices-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() =>
              startFlow("sign-out-other-devices", "start_auth_session_deletion", {
                allOtherDevices: true
              })
            }
          >
            Sign out of all other devices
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
          address, email address and phone number) may be retained for up to 90 days.
        </p>
        <button
          id="delete-account-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => startFlow("delete-account", "start_account_deletion", {})}
        >
          Delete account
        </button>
      </section>
    </>
  )
}
