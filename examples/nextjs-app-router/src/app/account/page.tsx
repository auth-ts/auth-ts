import { Suspense } from "react"
import { requireSession, requireUser } from "@/lib/session"
import { saveName } from "./actions"
import { SignOutButton } from "./sign-out-button"

export default function AccountPage() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Account />
    </Suspense>
  )
}

async function Account() {
  const session = await requireSession()
  const user = await requireUser()

  return (
    <>
      <h1>Signed in as {user.emailAddress}</h1>
      <form action={saveName.bind(null, session.id)}>
        <label>
          Your name <input name="name" defaultValue={user.name ?? ""} maxLength={100} />
        </label>
        <button>Save</button>
      </form>
      <SignOutButton />
    </>
  )
}
