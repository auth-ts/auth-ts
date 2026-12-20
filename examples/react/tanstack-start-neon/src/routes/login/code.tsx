import { isAuthError } from "@auth-ts/core/client"
import {
  ArrowLeftIcon,
  ArrowRightEndOnRectangleIcon
} from "@heroicons/react/24/outline"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { Notice } from "../../components/notice"
import { NoticeAlert } from "../../components/notice"
import { useCountdown } from "../../hooks/use-countdown"
import { UNEXPECTED } from "../../hooks/use-report-error"
import { authClient } from "../../lib/auth-client"
import { requireEmail } from "../../lib/email-enabled"
import { SIGN_IN_EMAIL_KEY } from "../../lib/sign-in-email"

export const Route = createFileRoute("/login/code")({
  head: () => ({
    meta: [{ title: "Sign in with email code · auth.ts Demo" }]
  }),
  beforeLoad: requireEmail,
  component: CodePage
})

const RESEND_SECONDS = 30

function CodePage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [notice, setNotice] = useState<Notice | null>(
    import.meta.env.DEV
      ? { text: "Check the server console for your code.", tone: "info" }
      : null
  )
  const [cooldown, startCooldown] = useCountdown()
  const [resendIn, startResendIn] = useCountdown()
  const [pending, setPending] = useState<"code" | "resend" | "cancel" | null>(
    null
  )

  // Storage survives a reload; state doesn't
  useEffect(() => {
    const stored = sessionStorage.getItem(SIGN_IN_EMAIL_KEY)
    if (stored) {
      setEmail(stored)
      startResendIn(RESEND_SECONDS)
    } else {
      void navigate({
        to: "/login",
        search: { error: "signInNotFound" },
        replace: true
      })
    }
  }, [navigate, startResendIn])

  const leave = async (search: { error?: string; requestId?: string }) => {
    sessionStorage.removeItem(SIGN_IN_EMAIL_KEY)
    await navigate({ to: "/login", search })
  }

  const report = async (error: unknown) => {
    if (
      isAuthError(error) &&
      error.errorCode === "email_address_already_verified"
    ) {
      await navigate({ to: "/login/set-password" })
      return
    }
    if (
      isAuthError(error) &&
      (error.errorCode === "invalid_email_code_signin_session_token" ||
        error.errorCode === "invalid_signup_session_token")
    ) {
      await leave({
        error: "signInExpired",
        ...(error.requestId ? { requestId: error.requestId } : {})
      })
      return
    }
    setPending(null)
    if (isAuthError(error) && error.retryAfter) startCooldown(error.retryAfter)

    setNotice(
      isAuthError(error)
        ? { text: error.message, tone: "error", requestId: error.requestId }
        : { text: UNEXPECTED, tone: "error" }
    )
  }

  const submitCode = async () => {
    setNotice(null)
    setPending("code")
    try {
      const result = await authClient.signInWithCode({ code })
      if ("passwordRequired" in result) {
        await navigate({ to: "/login/set-password" })
        return
      }
      sessionStorage.removeItem(SIGN_IN_EMAIL_KEY)
      await queryClient.invalidateQueries()
      await navigate({ to: "/todos" })
    } catch (error) {
      await report(error)
    }
  }

  const sendNewCode = async () => {
    if (!email) return
    setNotice(null)
    setPending("resend")
    try {
      await authClient.sendSignInCode({ email })
      setPending(null)
      setCode("")
      startResendIn(RESEND_SECONDS)
      setNotice({ text: "We've sent you a new code.", tone: "info" })
    } catch (error) {
      await report(error)
    }
  }

  const cancel = async () => {
    setNotice(null)
    setPending("cancel")
    try {
      await authClient.cancelSignIn()
    } catch (error) {
      if (
        !(
          isAuthError(error) &&
          error.errorCode === "invalid_email_code_signin_session_token"
        )
      ) {
        await report(error)
        return
      }
    }
    await leave({})
  }

  return (
    <section className="mx-auto max-w-sm">
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-5">
          <div>
            <h1 className="card-title text-2xl">Sign in with email code</h1>
            <p className="text-sm text-base-content/60">
              We sent an 8-character one-time code to{" "}
              {email ?? "your email address"}.
            </p>
          </div>

          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void submitCode()
            }}
          >
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                Code (hyphens and spaces are optional)
              </legend>
              <input
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                required
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="ABCD-EFGH"
                className="input w-full text-center font-mono text-lg tracking-[0.4em]"
              />
            </fieldset>
            <button
              type="submit"
              disabled={cooldown > 0 || pending !== null}
              className="btn btn-primary w-full"
            >
              {pending === "code" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : cooldown ? (
                `Try again in ${cooldown}s`
              ) : (
                <>
                  <ArrowRightEndOnRectangleIcon className="size-4" />
                  Continue
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void sendNewCode()}
              disabled={
                resendIn > 0 ||
                cooldown > 0 ||
                pending !== null ||
                email === null
              }
              className="btn btn-ghost btn-sm w-full"
            >
              {pending === "resend" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : null}
              {resendIn > 0
                ? `Send a new code in ${resendIn}s`
                : "Send a new code"}
            </button>
            <button
              type="button"
              onClick={() => void cancel()}
              disabled={pending !== null}
              className="btn btn-ghost btn-sm w-full"
            >
              {pending === "cancel" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : (
                <ArrowLeftIcon className="size-4" />
              )}
              Cancel
            </button>
          </form>

          {notice ? <NoticeAlert notice={notice} /> : null}
        </div>
      </div>
    </section>
  )
}
