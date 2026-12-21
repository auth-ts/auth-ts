import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { authClient } from "../../lib/auth-client"
import { canSendCodes } from "../../lib/codes"
import { getErrorMessage } from "../../lib/messages"
import { getUserIdentifier } from "../../lib/phone-number"
import { redirectTo, requireSignedOut } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_up.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()

  if (!canSendCodes) {
    redirectTo("/sign-in")
  }
})

export const Route = createFileRoute("/sign-up/")({
  head: () => ({
    meta: [{ title: "Create an account | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpPage
})

function SignUpPage() {
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const userIdentifier = getUserIdentifier(
      new FormData(event.currentTarget).get("identifier") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("start_signup", userIdentifier)

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      await navigate({
        to:
          "phoneNumber" in userIdentifier
            ? "/sign-up/verify-phone-number"
            : "/sign-up/verify-email-address"
      })
    })
  }

  return (
    <>
      <h1>Create an account</h1>
      <p>
        An email address must be lowercase and no more than 100 characters long. A phone number must
        include your country code, such as +1 415 555 0123.
      </p>
      <form id="sign-up-form" onSubmit={handleSubmit}>
        <label htmlFor="sign-up-form-identifier-input">Email address or phone number</label>
        <input id="sign-up-form-identifier-input" name="identifier" required maxLength={100} />
        <button id="sign-up-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="sign-in-link" to="/sign-in" className="link-button">
        Sign in with an existing account
      </Link>
    </>
  )
}
