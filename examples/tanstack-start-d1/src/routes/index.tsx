import { Link, createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { requireSignedOut } from "../lib/session"
import stylesheet from "../styles/home.css?url"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
})

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [{ title: "auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: HomePage
})

function HomePage() {
  return (
    <>
      <h1>auth.ts example</h1>
      <div id="auth">
        <Link to="/sign-in" className="block-button">
          Sign in
        </Link>
        <Link to="/sign-up" className="block-button">
          Create an account
        </Link>
      </div>
    </>
  )
}
