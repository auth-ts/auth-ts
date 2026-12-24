import { ItemNotFoundError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/rename_passkey.css?url"

const loadPage = createServerFn()
  .validator((passkeyId: string) => passkeyId)
  .handler(async ({ data: passkeyId }) => {
    const { authSession } = await requireAuthSession()
    const passkey = await redirectOnError(auth.getPasskey(passkeyId), ItemNotFoundError, "/account")

    if (passkey.userId !== authSession.userId) {
      redirectTo("/account")
    }

    return { passkeyName: passkey.name }
  })

export const Route = createFileRoute("/rename-passkey/$passkeyId")({
  head: () => ({
    meta: [{ title: "Rename a passkey | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: ({ params }) => loadPage({ data: params.passkeyId }),
  component: RenamePasskeyPage
})

function RenamePasskeyPage() {
  const { passkeyId } = Route.useParams()
  const { passkeyName: currentPasskeyName } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passkeyName = (new FormData(event.currentTarget).get("passkey_name") as string).trim()

    void run("submit", async () => {
      const result = await authClient.sendAction("rename_passkey", { passkeyId, passkeyName })

      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Rename a passkey</h1>
      <p>
        The name must contain only standard characters (excluding double quotes) and must be 50
        characters or fewer.
      </p>
      <form id="rename-passkey-form" onSubmit={handleSubmit}>
        <label htmlFor="rename-passkey-form-name-input">Passkey name</label>
        <input
          id="rename-passkey-form-name-input"
          name="passkey_name"
          required
          defaultValue={currentPasskeyName}
        />
        <button id="rename-passkey-form-submit-button" disabled={pending !== null}>
          Rename passkey
        </button>
      </form>
      <Link id="cancel-link" to="/account" className="link-button">
        Cancel
      </Link>
    </>
  )
}
