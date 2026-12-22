import type { ActionInput } from "@auth-ts/auth/client"
import { Display, Smartphone } from "@gravity-ui/icons"
import { ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../lib/auth"
import { authClient } from "../lib/auth-client"
import { AuthSessionDetails, describeAuthSession } from "../lib/auth-sessions"
import { canSendCodes } from "../lib/codes"
import { startDataExport } from "../lib/data-export"
import { getIdentityVerificationMethods } from "../lib/identity"
import { getErrorMessage } from "../lib/messages"
import {
  getEnabledOAuthProviders,
  oauthProviderNames,
  useErrorAlert,
  validateErrorSearch
} from "../lib/oauth"
import { redirectOnError, requireAuthSession } from "../lib/session"
import { twoFactorMethodNames } from "../lib/two-factor"
import { useAction } from "../lib/use-action"
import stylesheet from "../styles/account.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const user = await redirectOnError(
    auth.getUser(authSession.userId),
    ItemNotFoundError,
    "/sign-in"
  )

  const passkeys = await auth.getUserPasskeys(user.id)
  const oauthAccounts = await auth.getUserOAuthAccounts(user.id)
  const twoFactorMethods = await auth.getUserTwoFactorMethods(user.id)
  const recoveryCodeCount = await auth.getUserRecoveryCodeCount(user.id)
  const authSessions = await auth.getUserAuthSessions(user.id)

  const methods = getIdentityVerificationMethods({
    user,
    passkeyCount: passkeys.length,
    oauthAccounts,
    enabledOAuthProviders: getEnabledOAuthProviders(),
    canSendCodes
  })

  return {
    authSessionId: authSession.id,
    userId: user.id,
    userEmailAddress: user.emailAddress,
    userPhoneNumber: user.phoneNumber,
    userDisplayUsername: user.displayUsername,
    userPasswordSet: user.passwordHash !== null,
    passkeyOnly: user.passkeyOnly,
    twoFactorEnabled: user.twoFactorEnabled,
    twoFactorMethods,
    recoveryCodeCount,
    identityVerificationAvailable:
      methods.passkey ||
      methods.passwordVerificationPath !== undefined ||
      methods.emailCode ||
      methods.phoneCode ||
      methods.oauthProviders.length > 0,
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
    authSessionId,
    userId,
    userEmailAddress,
    userPhoneNumber,
    userDisplayUsername,
    userPasswordSet,
    passkeyOnly,
    twoFactorEnabled,
    twoFactorMethods,
    recoveryCodeCount,
    identityVerificationAvailable,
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
      | "start_username_update"
      | "start_password_update"
      | "start_passkey_registration"
      | "start_passkey_deletion"
      | "start_passkey_only_update"
      | "start_recovery_code_generation"
      | "start_two_factor_registration"
      | "start_two_factor_deletion"
      | "start_oauth_account_connection"
      | "start_oauth_account_disconnection"
      | "start_auth_session_deletion"
      | "start_account_deletion"
  >(name: string, action: A, values: ActionInput<A>, path = "/verify-identity") {
    void run(name, async () => {
      const result = await authClient.sendAction(action, values)

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: path })
    })
  }

  function handleExportData() {
    void run("export-data", async () => {
      const { errorCode } = await startDataExport({ data: authSessionId })

      if (errorCode !== null) {
        return await expire()
      }

      await navigate({ to: "/verify-identity" })
    })
  }

  function signOut(
    name: string,
    action: "sign_out" | "sign_out_all_devices",
    forgetDevice = false
  ) {
    if (name === "sign-out-all" && !confirm("Do you want to sign out of all devices?")) {
      return
    }

    void run(name, async () => {
      const result = await (action === "sign_out"
        ? authClient.sendAction("sign_out", { authSessionId, forgetDevice })
        : authClient.sendAction("sign_out_all_devices"))

      if (!result.ok) {
        if (
          result.errorCode === "invalid_auth_session_token" ||
          result.errorCode === "auth_session_not_found"
        ) {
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
        {userDisplayUsername === null ? (
          <button
            id="set-username-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() => void navigate({ to: "/set-username" })}
          >
            Choose username
          </button>
        ) : (
          <button
            id="update-username-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() => startFlow("update-username", "start_username_update", {})}
          >
            Update username
          </button>
        )}
      </section>
      {userPasswordSet && !passkeyOnly ? (
        <section>
          <h2>Update password</h2>
          <button
            id="update-password-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() =>
              startFlow(
                "update-password",
                "start_password_update",
                {},
                twoFactorEnabled ? "/verify-identity" : "/update-password/verify-password"
              )
            }
          >
            Update password
          </button>
        </section>
      ) : null}
      {userPasswordSet && (!passkeyOnly || twoFactorEnabled) ? (
        <section>
          <h2>Two-step verification</h2>
          <p id="two-factor-description">
            {twoFactorEnabled
              ? "On. After your password, we ask for a code. You can use any of these methods."
              : "After your password, also enter a code from an authenticator app, email or text message."}{" "}
            It doesn't change signing in without your password.
          </p>
          {twoFactorMethods.length > 0 ? (
            <ul id="two-factor-methods-list">
              {twoFactorMethods.map((method) => {
                const recipient = {
                  totp: null,
                  email_code: userEmailAddress,
                  phone_code: userPhoneNumber
                }[method]

                return (
                  <li key={method}>
                    <p>
                      {
                        {
                          totp: "Authenticator app",
                          email_code: "Email",
                          phone_code: "Text message"
                        }[method]
                      }
                      {recipient === null ? "" : `: ${recipient}`}
                    </p>
                    <button
                      className="link-button"
                      aria-label={`Remove ${twoFactorMethodNames[method]}`}
                      disabled={pending !== null}
                      onClick={() =>
                        startFlow(method, "start_two_factor_deletion", { twoFactorMethod: method })
                      }
                    >
                      Remove
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}
          {passkeyOnly ? null : (
            <button
              id="set-up-two-factor-button"
              className="block-button"
              disabled={pending !== null || !identityVerificationAvailable}
              onClick={() => startFlow("set-up-two-factor", "start_two_factor_registration", {})}
            >
              {twoFactorEnabled ? "Add or replace a method" : "Turn on two-step verification"}
            </button>
          )}
        </section>
      ) : null}
      {!userPasswordSet && !passkeyOnly && canSendCodes ? (
        <section>
          <h2>Set password</h2>
          <button
            id="set-password-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() => startFlow("set-password", "start_password_update", {})}
          >
            Set password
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
                <div className="controls">
                  <button
                    className="rename-passkey-button link-button"
                    disabled={pending !== null}
                    onClick={() =>
                      void navigate({
                        to: "/rename-passkey/$passkeyId",
                        params: { passkeyId: passkey.id }
                      })
                    }
                  >
                    Rename
                  </button>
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
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {identityVerificationAvailable ? null : (
          <p className="identity-verification-unavailable">
            To register a passkey, first add an email address or phone number. You need one of them
            to verify your identity.
          </p>
        )}
        {passkeyRegistrationAvailable ? (
          <button
            id="register-passkey-button"
            className="block-button"
            disabled={pending !== null || !identityVerificationAvailable}
            onClick={() => startFlow("register-passkey", "start_passkey_registration", {})}
          >
            Register passkey
          </button>
        ) : null}
      </section>
      <section>
        <h2>Recovery codes</h2>
        <p id="recovery-codes-description">
          {recoveryCodeCount > 0
            ? `You have ${recoveryCodeCount} unused recovery ${recoveryCodeCount === 1 ? "code" : "codes"}.`
            : twoFactorEnabled
              ? "You have no recovery codes left. Generate new ones, or you could lose access to your account."
              : "You have no recovery codes."}{" "}
          They get you back into your account if you can't complete two-step verification, or if you
          only allow passkeys and lose them.
        </p>
        {identityVerificationAvailable ? null : (
          <p className="identity-verification-unavailable">
            To generate recovery codes, first add an email address or phone number. You need one of
            them to verify your identity.
          </p>
        )}
        <button
          id="generate-recovery-codes-button"
          className="block-button"
          disabled={pending !== null || !identityVerificationAvailable}
          onClick={() => startFlow("recovery-codes", "start_recovery_code_generation", {})}
        >
          {recoveryCodeCount > 0 ? "Generate new recovery codes" : "Generate recovery codes"}
        </button>
      </section>
      <section>
        <h2>Passkey-only sign-in</h2>
        <p id="passkey-only-description">
          {passkeyOnly
            ? "You can only sign in with your passkeys. Your other ways to sign in are kept, but don't work."
            : "Only allow signing in with your passkeys. This protects your account even if someone gets your password, email inbox, phone number or connected accounts."}{" "}
          {passkeyOnly || (passkeys.length > 0 && recoveryCodeCount > 0)
            ? ""
            : "Register a passkey and generate recovery codes first."}{" "}
          {passkeys.length === 1
            ? "We recommend registering another passkey on a different device."
            : ""}
        </p>
        <button
          id="passkey-only-button"
          className="block-button"
          disabled={
            pending !== null || (!passkeyOnly && (passkeys.length < 1 || recoveryCodeCount < 1))
          }
          onClick={() =>
            startFlow("passkey-only", "start_passkey_only_update", { passkeyOnly: !passkeyOnly })
          }
        >
          {passkeyOnly ? "Turn off passkey-only sign-in" : "Turn on passkey-only sign-in"}
        </button>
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
                    disabled={pending !== null || !identityVerificationAvailable}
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
          {identityVerificationAvailable ? null : (
            <p className="identity-verification-unavailable">
              To connect or disconnect an account, first add an email address or phone number. You
              need one of them to verify your identity.
            </p>
          )}
          <div id="connect-account-controls">
            {oauthProviders.map((provider) => (
              <button
                key={provider}
                className="block-button"
                disabled={pending !== null || !identityVerificationAvailable}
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
        {authSessions.length > 1 || twoFactorEnabled ? (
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
          {twoFactorEnabled ? (
            <button
              id="sign-out-and-forget-device-button"
              className="link-button"
              disabled={pending !== null}
              onClick={() => signOut("sign-out-and-forget-device", "sign_out", true)}
            >
              Sign out and forget this device
            </button>
          ) : null}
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
        <h2>Export your data</h2>
        <p id="export-data-description">
          Download your account information, passkeys, connected accounts and active sessions.
        </p>
        <button
          id="export-data-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleExportData}
        >
          Export data
        </button>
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
