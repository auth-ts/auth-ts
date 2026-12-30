import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { useEffect, useRef, useState } from "react"
import { authClient } from "../../lib/auth-client"
import { canSendCodes } from "../../lib/codes"
import { getErrorMessage } from "../../lib/messages"
import { getEnabledOAuthProviders, useErrorAlert, validateSigninSearch } from "../../lib/oauth"
import { OAuthButtons } from "../../lib/oauth-buttons"
import { getAccountIdentifier } from "../../lib/phone-number"
import { requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_in.css?url"
import { decodeBase64, getAssertionValues } from "../../lib/webauthn"

const loadPage = createServerFn()
  .validator((search: { addAccount?: true }) => search)
  .handler(async ({ data }) => {
    await requireSignedOut(data)
    return {
      oauthProviders: getEnabledOAuthProviders()
    }
  })

export const Route = createFileRoute("/sign-in/")({
  head: () => ({
    meta: [{ title: "Sign in | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateSigninSearch,
  loaderDeps: ({ search: { addAccount } }) => ({ addAccount }),
  loader: ({ deps }) => loadPage({ data: deps }),
  component: SignInPage
})

function SignInPage() {
  const data = Route.useLoaderData()
  const { error, addAccount } = Route.useSearch()
  useErrorAlert(error)
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const rememberMeInput = useRef<HTMLInputElement>(null)

  const attempt = useRef<{
    id: string
    challenge: string
    refreshAt: number
  } | null>(null)

  const conditionalRequest = useRef<AbortController>(null)

  function isRememberMeChecked() {
    return rememberMeInput.current!.checked
  }

  async function completePasskeySignin(
    passkeySigninAttemptId: string,
    credential: PublicKeyCredential
  ): Promise<string | void> {
    const values = getAssertionValues(credential)

    const result = await authClient.sendAction("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId,
      ...values,
      // Always there, because the page didn't ask for certain passkeys.
      webauthnUserHandle: values.webauthnUserHandle!,
      rememberMe: isRememberMeChecked()
    })

    if (!result.ok) {
      // This browser no longer has its cookie, so the next click starts another one.
      if (result.errorCode === "passkey_signin_attempt_not_found") {
        attempt.current = null
      }

      return getErrorMessage(result.errorCode)
    }

    window.location.assign("/account")
  }

  useEffect(() => {
    const controller = new AbortController()
    conditionalRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 60 * 60 * 1000)

    void (async () => {
      let available = false

      try {
        available =
          typeof PublicKeyCredential !== "undefined" &&
          typeof PublicKeyCredential.isConditionalMediationAvailable === "function" &&
          (await PublicKeyCredential.isConditionalMediationAvailable())
      } catch {
        return
      }

      if (!available || controller.signal.aborted) {
        return
      }

      let result

      try {
        result = await authClient.sendAction("start_passkey_signin")
      } catch {
        return
      }

      if (!result.ok || controller.signal.aborted) {
        return
      }

      const passkeyAttempt = {
        id: result.values.passkeySigninAttemptId,
        challenge: result.values.webauthnChallenge,
        refreshAt: Date.now() + 50 * 60 * 1000
      }

      attempt.current = passkeyAttempt

      let credential: PublicKeyCredential

      try {
        credential = (await navigator.credentials.get({
          publicKey: {
            challenge: decodeBase64(passkeyAttempt.challenge),
            userVerification: "required"
          },
          mediation: "conditional",
          signal: controller.signal
        })) as PublicKeyCredential
      } catch {
        return
      }

      await run("passkey", () => completePasskeySignin(passkeyAttempt.id, credential))
    })()

    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [])

  function handlePasskeySignIn() {
    void run("passkey", async () => {
      conditionalRequest.current?.abort()

      if (attempt.current === null || Date.now() >= attempt.current.refreshAt) {
        const result = await authClient.sendAction("start_passkey_signin")

        if (!result.ok) {
          return getErrorMessage(result.errorCode)
        }

        attempt.current = {
          id: result.values.passkeySigninAttemptId,
          challenge: result.values.webauthnChallenge,
          refreshAt: Date.now() + 50 * 60 * 1000
        }
      }

      const currentAttempt = attempt.current
      let credential: PublicKeyCredential

      try {
        credential = (await navigator.credentials.get({
          publicKey: {
            challenge: decodeBase64(currentAttempt.challenge),
            userVerification: "required",
            timeout: 5 * 60 * 1000
          }
        })) as PublicKeyCredential
      } catch (error) {
        console.error(error)
        return
      }

      return await completePasskeySignin(currentAttempt.id, credential)
    })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const userIdentifier = getAccountIdentifier(identifier)

    if (password === "" && "phoneNumber" in userIdentifier) {
      void run("phone-code", async () => {
        const result = await authClient.sendAction("start_phone_code_signin", {
          ...userIdentifier,
          rememberMe: isRememberMeChecked()
        })

        if (!result.ok) {
          return getErrorMessage(result.errorCode)
        }

        await navigate({ to: "/sign-in/verify-phone-code" })
      })

      return
    }

    if (password === "" && "emailAddress" in userIdentifier) {
      void run("email-code", async () => {
        const result = await authClient.sendAction("start_email_code_signin", {
          ...userIdentifier,
          rememberMe: isRememberMeChecked()
        })

        if (!result.ok) {
          return getErrorMessage(result.errorCode)
        }

        await navigate({ to: "/sign-in/verify-email-code" })
      })

      return
    }

    void run("password", async () => {
      if (password === "") {
        return "Please enter your password to sign in with a username."
      }

      const result = await authClient.sendAction("sign_in", {
        ...userIdentifier,
        password,
        rememberMe: isRememberMeChecked()
      })

      if (!result.ok && result.errorCode === "two_factor_required") {
        await navigate({ to: "/verify-two-factor" })
        return
      }

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      window.location.assign("/account")
    })
  }

  const rememberMeCheckbox = (
    <label className="remember-me">
      <input ref={rememberMeInput} type="checkbox" defaultChecked />
      Stay signed in
    </label>
  )

  return (
    <>
      <h1>{addAccount ? "Add another account" : "Sign in"}</h1>
      {canSendCodes ? (
        <form id="sign-in-form" onSubmit={handleSubmit}>
          <label htmlFor="sign-in-form-identifier-input">
            Email address (lowercase), phone number (with country code) or username
          </label>
          <input
            id="sign-in-form-identifier-input"
            name="identifier"
            autoComplete="username webauthn"
            required
            maxLength={100}
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
          <label htmlFor="sign-in-form-password-input">Password</label>
          <input
            id="sign-in-form-password-input"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {rememberMeCheckbox}
          <button id="sign-in-form-submit-button" disabled={pending !== null}>
            Continue
          </button>
        </form>
      ) : (
        <>
          <p>This demo doesn't send emails or texts. Sign in with GitHub to create an account.</p>
          {rememberMeCheckbox}
        </>
      )}
      <button
        id="sign-in-with-passkey-button"
        className="link-button"
        disabled={pending !== null}
        onClick={handlePasskeySignIn}
      >
        Sign in with passkeys
      </button>
      <OAuthButtons
        providers={data.oauthProviders}
        addAccount={addAccount}
        isRememberMeChecked={isRememberMeChecked}
      />
      <div id="links">
        {canSendCodes ? (
          <>
            <Link
              id="create-account-link"
              to="/sign-up"
              search={{ addAccount }}
              className="link-button"
            >
              Create a new account
            </Link>
            <Link id="forgot-password-link" to="/reset-password" className="link-button">
              Forgot password
            </Link>
          </>
        ) : null}
        <Link
          id="recover-account-link"
          to="/recover-account"
          search={{ addAccount }}
          className="link-button"
        >
          Lost your passkeys?
        </Link>
      </div>
    </>
  )
}
