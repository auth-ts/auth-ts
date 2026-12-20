import { isAuthError } from "@auth-ts/core/client"
import { ArrowLeftIcon, LockClosedIcon } from "@heroicons/react/24/outline"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { Notice } from "../../components/notice"
import { NoticeAlert } from "../../components/notice"
import { useCountdown } from "../../hooks/use-countdown"
import { UNEXPECTED } from "../../hooks/use-report-error"
import { authClient } from "../../lib/auth-client"
import { requireEmail } from "../../lib/email-enabled"
import { PASSWORD_RULES } from "../../lib/password-rules"
import { SIGN_IN_EMAIL_KEY } from "../../lib/sign-in-email"
import { USERNAME_RULES } from "../../lib/username-rules"

export const Route = createFileRoute("/login/set-password")({
  head: () => ({
    meta: [{ title: "Set your password · auth.ts Demo" }]
  }),
  beforeLoad: requireEmail,
  component: SetPasswordPage
})

function SetPasswordPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [username, setUsername] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cooldown, startCooldown] = useCountdown()
  const [pending, setPending] = useState<"set" | "cancel" | null>(null)

  // Storage survives a reload; state doesn't
  useEffect(() => {
    setEmail(sessionStorage.getItem(SIGN_IN_EMAIL_KEY) ?? "")
  }, [])

  const leave = async (search: { error?: string; requestId?: string }) => {
    sessionStorage.removeItem(SIGN_IN_EMAIL_KEY)
    await navigate({ to: "/login", search })
  }

  const report = async (error: unknown) => {
    if (
      isAuthError(error) &&
      (error.errorCode === "invalid_signup_session_token" ||
        error.errorCode === "conflict")
    ) {
      await leave({
        error: "signInExpired",
        ...(error.requestId ? { requestId: error.requestId } : {})
      })
      return
    }
    if (
      isAuthError(error) &&
      error.errorCode === "email_address_not_verified"
    ) {
      await navigate({ to: "/login/code" })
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

  const createAccount = async () => {
    setNotice(null)
    setPending("set")
    try {
      await authClient.setSignupPassword({
        password,
        ...(username.trim() ? { username } : {})
      })
      sessionStorage.removeItem(SIGN_IN_EMAIL_KEY)
      await queryClient.invalidateQueries()
      await navigate({ to: "/todos" })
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
            <h1 className="card-title text-2xl">Set your password</h1>
            <p className="text-sm text-base-content/60">{PASSWORD_RULES}</p>
          </div>

          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void createAccount()
            }}
          >
            <input
              name="email"
              autoComplete="username"
              value={email}
              readOnly
              hidden
            />
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Username (optional)</legend>
              <input
                autoComplete="off"
                autoCapitalize="none"
                maxLength={31}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="input w-full"
              />
              <p className="label">{USERNAME_RULES}</p>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Password</legend>
              <input
                type="password"
                required
                autoComplete="new-password"
                minLength={10}
                maxLength={100}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="input w-full"
              />
            </fieldset>
            <button
              type="submit"
              disabled={cooldown > 0 || pending !== null}
              className="btn btn-primary w-full"
            >
              {pending === "set" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : cooldown ? (
                `Try again in ${cooldown}s`
              ) : (
                <>
                  <LockClosedIcon className="size-4" />
                  Create account
                </>
              )}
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
