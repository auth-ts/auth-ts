import { isAuthError } from "@auth-ts/core/client"
import { ArrowLeftIcon } from "@heroicons/react/24/outline"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { Notice } from "../../components/notice"
import { NoticeAlert } from "../../components/notice"
import { useCountdown } from "../../hooks/use-countdown"
import { UNEXPECTED } from "../../hooks/use-report-error"
import { authClient } from "../../lib/auth-client"
import { requireEmail } from "../../lib/email-enabled"
import { PASSWORD_RULES } from "../../lib/password-rules"
import { PASSWORD_RESET_EMAIL_KEY } from "../../lib/sign-in-email"

type Step = "code" | "password"

export const Route = createFileRoute("/login/reset-password")({
  head: () => ({
    meta: [{ title: "Reset your password · auth.ts Demo" }]
  }),
  beforeLoad: requireEmail,
  component: ResetPasswordPage,
  validateSearch: (search: Record<string, unknown>): { step?: Step } =>
    search.step === "code" || search.step === "password"
      ? { step: search.step }
      : {}
})

const titles = {
  email: "Reset your password",
  code: "Verify email code",
  password: "Set your new password"
}

function ResetPasswordPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const step = Route.useSearch().step ?? "email"
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cooldown, startCooldown] = useCountdown()
  const [pending, setPending] = useState<"submit" | "cancel" | null>(null)

  // Storage survives a reload; state doesn't
  useEffect(() => {
    setEmail(sessionStorage.getItem(PASSWORD_RESET_EMAIL_KEY) ?? "")
  }, [])

  const open = async (next?: Step) => {
    setPending(null)
    await navigate({
      to: "/login/reset-password",
      search: next ? { step: next } : {}
    })
  }

  const leave = async (search: { error?: string; requestId?: string }) => {
    sessionStorage.removeItem(PASSWORD_RESET_EMAIL_KEY)
    await navigate({ to: "/login", search })
  }

  const run = async (name: typeof pending, action: () => Promise<void>) => {
    setNotice(null)
    setPending(name)
    try {
      await action()
    } catch (error) {
      if (
        isAuthError(error) &&
        error.errorCode === "invalid_password_reset_session_token"
      ) {
        await leave({
          error: "passwordResetExpired",
          ...(error.requestId ? { requestId: error.requestId } : {})
        })
        return
      }
      if (
        isAuthError(error) &&
        error.errorCode === "identity_verification_already_completed"
      ) {
        await open("password")
        return
      }
      if (isAuthError(error) && error.errorCode === "identity_not_verified") {
        await open("code")
        return
      }
      setPending(null)
      if (isAuthError(error) && error.retryAfter) {
        startCooldown(error.retryAfter)
      }
      setNotice(
        isAuthError(error)
          ? { text: error.message, tone: "error", requestId: error.requestId }
          : { text: UNEXPECTED, tone: "error" }
      )
    }
  }

  const start = () =>
    run("submit", async () => {
      await authClient.startPasswordReset({ email })
      sessionStorage.setItem(PASSWORD_RESET_EMAIL_KEY, email)
      if (import.meta.env.DEV) {
        setNotice({
          text: "Check the server console for your code.",
          tone: "info"
        })
      }
      await open("code")
    })

  const verify = () =>
    run("submit", async () => {
      await authClient.verifyPasswordReset({ code })
      await open("password")
    })

  const setPassword = () =>
    run("submit", async () => {
      await authClient.setPasswordResetNewPassword({ newPassword })
      sessionStorage.removeItem(PASSWORD_RESET_EMAIL_KEY)
      await queryClient.invalidateQueries()
      await navigate({ to: "/todos" })
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelPasswordReset()
      await leave({})
    })

  const submit = { email: start, code: verify, password: setPassword }[step]

  return (
    <section className="mx-auto max-w-sm">
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-5">
          <div>
            <h1 className="card-title text-2xl">{titles[step]}</h1>
            <p className="text-sm text-base-content/60">
              {step === "email"
                ? "Enter your account email address and we'll email you a password reset code."
                : step === "code"
                  ? `We sent an 8-character code to ${email || "your email address"}. It may take up to 30 seconds to arrive. Check your spam or junk folder if you don't see it.`
                  : PASSWORD_RULES}
            </p>
          </div>

          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            {step === "email" ? (
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  Email address (lowercase)
                </legend>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={100}
                  className="input w-full"
                />
              </fieldset>
            ) : step === "code" ? (
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  Password reset code (hyphens and spaces are optional)
                </legend>
                <input
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  required
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.toUpperCase())
                  }
                  placeholder="ABCD-EFGH"
                  className="input w-full text-center font-mono text-lg tracking-[0.4em]"
                />
              </fieldset>
            ) : (
              <>
                <input
                  name="email"
                  autoComplete="username"
                  value={email}
                  readOnly
                  hidden
                />
                <fieldset className="fieldset">
                  <legend className="fieldset-legend">New password</legend>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    minLength={10}
                    maxLength={100}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    className="input w-full"
                  />
                </fieldset>
              </>
            )}
            <button
              type="submit"
              disabled={cooldown > 0 || pending !== null}
              className="btn btn-primary w-full"
            >
              {pending === "submit" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : cooldown ? (
                `Try again in ${cooldown}s`
              ) : step === "password" ? (
                "Reset password"
              ) : (
                "Continue"
              )}
            </button>
            {step === "email" ? (
              <Link to="/login/password" className="btn btn-ghost btn-sm">
                <ArrowLeftIcon className="size-4" />
                Back
              </Link>
            ) : (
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
            )}
          </form>

          {notice ? <NoticeAlert notice={notice} /> : null}
        </div>
      </div>
    </section>
  )
}
