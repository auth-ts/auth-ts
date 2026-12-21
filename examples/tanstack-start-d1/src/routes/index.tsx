import { Link, createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { auth } from "../lib/auth";
import { resolvePage } from "../lib/page";
import stylesheet from "../styles/home.css?url";

const loadPage = createServerFn().handler(async () =>
  resolvePage(await auth.pages.home(getRequest())),
);

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [{ title: "auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }],
  }),
  loader: () => loadPage(),
  component: HomePage,
});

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
  );
}
