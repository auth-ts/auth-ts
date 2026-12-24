import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { authClient } from "../../lib/auth-client"
import { normalizeEmailCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { validateSigninSearch } from "../../lib/oauth"
import { requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/recover_account.css?url"

const loadPage = createServerFn()
  .validator((search: { addAccount?: true }) => search)
  .handler(({ data }) => requireSignedOut(data))

export const Route = createFileRoute("/recover-account/")({
  head: () => ({
    meta: [{ title: "Recover your account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateSigninSearch,
  loaderDeps: ({ search: { addAccount } }) => ({ addAccount }),
  loader: ({ deps }) => loadPage({ data: deps }),
  component: RecoverAccountPage
})

function RecoverAccountPage() {
  const { addAccount } = Route.useSearch()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)
    const recoveryCode = normalizeEmailCode(formData.get("recovery_code") as string)
    const rememberMe = formData.has("remember-me")

    void run("submit", async () => {
      const result = await authClient.sendAction("start_account_recovery", {
        recoveryCode,
        rememberMe
      })

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/recover-account/register-passkey" })
    })
  }

  return (
    <>
      <h1>Recover your account</h1>
      <p>
        If your account only allows passkeys and you lost them, enter one of your recovery codes to
        register a new passkey.
      </p>
      <form id="recover-account-form" onSubmit={handleSubmit}>
        <label htmlFor="recover-account-form-recovery-code-input">
          Recovery code (hyphens and spaces are optional)
        </label>
        <input
          id="recover-account-form-recovery-code-input"
          name="recovery_code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <label className="remember-me">
          <input name="remember-me" type="checkbox" defaultChecked />
          Stay signed in
        </label>
        <button id="recover-account-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="sign-in-link" to="/sign-in" search={{ addAccount }} className="link-button">
        Sign in
      </Link>
    </>
  )
}
