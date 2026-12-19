import {
  ArrowRightEndOnRectangleIcon,
  ListBulletIcon
} from "@heroicons/react/24/outline"
import { createFileRoute, Link } from "@tanstack/react-router"

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "auth.ts Demo · Cloudflare D1 and server functions" },
      {
        name: "description",
        content:
          "Sign in with auth.ts and query Cloudflare D1 through server functions that check your token."
      }
    ]
  }),
  component: HomePage
})

function HomePage() {
  return (
    <section className="hero py-12">
      <div className="hero-content text-center">
        <div className="flex max-w-md flex-col items-center gap-6">
          <div className="badge badge-soft badge-primary">
            Cloudflare D1 + server functions
          </div>

          <h1 className="text-4xl font-bold tracking-tight">Hello world</h1>

          <p className="text-base-content/70">
            This demo signs tokens its server functions check. Open your todos
            to see the server do the filtering.
          </p>

          <div className="flex gap-2">
            <Link to="/todos" className="btn btn-primary">
              <ListBulletIcon className="size-4" />
              Open your todos
            </Link>

            <Link to="/login" className="btn btn-ghost">
              <ArrowRightEndOnRectangleIcon className="size-4" />
              Sign in
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
