import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../../lib/auth"
import { useEffect, useRef, useState } from "react"
import { authClient } from "../../lib/auth-client"
import { setCookie, setAuthSessionTokenCookie } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_in.css?url"
import { decodeBase64, getAssertionValues, encodeBase64 } from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
  const passkeySigninAttempt = await auth.createPasskeySigninAttempt()
  return {
    passkeySigninAttemptId: passkeySigninAttempt.id,
    passkeySigninWebauthnChallenge: encodeBase64(passkeySigninAttempt.challenge)
  }
})

export const Route = createFileRoute("/sign-in/")({
  head: () => ({
    meta: [{ title: "Sign in | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignInPage
})

function SignInPage() {
  const data = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [emailAddress, setEmailAddress] = useState("")
  const [password, setPassword] = useState("")
  const attempt = useRef({
    id: data.passkeySigninAttemptId,
    challenge: data.passkeySigninWebauthnChallenge,
    refreshAt: Date.now() + 50 * 60 * 1000
  })
  const conditionalRequest = useRef(new AbortController())

  async function completePasskeySignin(credential: PublicKeyCredential): Promise<string | void> {
    const result = await authClient.sendAction<{ authSessionToken: string }>(
      "verify_passkey_signin_webauthn_signature",
      {
        passkeySigninAttemptId: attempt.current.id,
        ...getAssertionValues(credential)
      }
    )
    if (!result.ok) {
      return getErrorMessage(result.errorCode)
    }
    setAuthSessionTokenCookie(result.values.authSessionToken)
    await navigate({ to: "/account" })
  }

  useEffect(() => {
    const controller = conditionalRequest.current
    const timeout = setTimeout(() => controller.abort(), 60 * 60 * 1000)
    void (async () => {
      if (!(await PublicKeyCredential.isConditionalMediationAvailable())) {
        return
      }
      let credential: PublicKeyCredential
      try {
        credential = (await navigator.credentials.get({
          publicKey: {
            challenge: decodeBase64(attempt.current.challenge),
            userVerification: "required"
          },
          mediation: "conditional",
          signal: controller.signal
        })) as PublicKeyCredential
      } catch {
        return
      }
      await run("passkey", () => completePasskeySignin(credential))
    })()
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [])

  function handlePasskeySignIn() {
    void run("passkey", async () => {
      if (Date.now() >= attempt.current.refreshAt) {
        const result = await authClient.sendAction<{
          passkeySigninAttemptId: string
          webauthnChallenge: string
        }>("start_passkey_signin", {})
        if (!result.ok) {
          return getErrorMessage(result.errorCode)
        }
        attempt.current = {
          id: result.values.passkeySigninAttemptId,
          challenge: result.values.webauthnChallenge,
          refreshAt: Date.now() + 50 * 60 * 1000
        }
      }
      conditionalRequest.current.abort()
      let credential: PublicKeyCredential
      try {
        credential = (await navigator.credentials.get({
          publicKey: {
            challenge: decodeBase64(attempt.current.challenge),
            userVerification: "required",
            timeout: 5 * 60 * 1000
          }
        })) as PublicKeyCredential
      } catch (error) {
        console.error(error)
        return
      }
      return await completePasskeySignin(credential)
    })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (password === "") {
      void run("email-code", async () => {
        const result = await authClient.sendAction<{ emailCodeSigninSessionToken: string }>(
          "start_email_code_signin",
          {
            emailAddress
          }
        )
        if (!result.ok) {
          return getErrorMessage(result.errorCode)
        }
        setCookie("email_code_signin_session_token", result.values.emailCodeSigninSessionToken)
        await navigate({ to: "/sign-in/verify-email-code" })
      })
      return
    }
    void run("password", async () => {
      const result = await authClient.sendAction<{ authSessionToken: string }>("sign_in", {
        emailAddress,
        password
      })
      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }
      setAuthSessionTokenCookie(result.values.authSessionToken)
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Sign in</h1>
      <form id="sign-in-form" onSubmit={handleSubmit}>
        <label htmlFor="sign-in-form-email-address-input">Email address (lowercase)</label>
        <input
          id="sign-in-form-email-address-input"
          name="email_address"
          type="email"
          autoComplete="username webauthn"
          required
          maxLength={100}
          value={emailAddress}
          onChange={(event) => setEmailAddress(event.target.value)}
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
        <button id="sign-in-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="sign-in-with-passkey-button"
        className="link-button"
        disabled={pending !== null}
        onClick={handlePasskeySignIn}
      >
        Sign in with passkeys
      </button>
      <div id="links">
        <Link id="create-account-link" to="/sign-up" className="link-button">
          Create a new account
        </Link>
        <Link id="forgot-password-link" to="/reset-password" className="link-button">
          Forgot password
        </Link>
      </div>
    </>
  )
}
