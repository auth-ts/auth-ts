import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { auth } from "../../lib/auth";
import { sendActionRequest, setCookie } from "../../lib/client";
import { getErrorMessage } from "../../lib/messages";
import { resolvePage } from "../../lib/page";
import { useAction } from "../../lib/use-action";
import stylesheet from "../../styles/sign_up.css?url";

const loadPage = createServerFn().handler(async () =>
  resolvePage(await auth.pages.signUp(getRequest())),
);

export const Route = createFileRoute("/sign-up/")({
  head: () => ({
    meta: [{ title: "Create an account | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }],
  }),
  loader: () => loadPage(),
  component: SignUpPage,
});

function SignUpPage() {
  const navigate = useNavigate();
  const { pending, run } = useAction();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const emailAddress = new FormData(event.currentTarget).get("email_address") as string;
    void run("submit", async () => {
      const result = await sendActionRequest<{ signupSessionToken: string }>("start_signup", {
        emailAddress,
      });
      if (!result.ok) {
        return getErrorMessage(result.errorCode);
      }
      setCookie("signup_session_token", result.values.signupSessionToken);
      await navigate({ to: "/sign-up/verify-email-address" });
    });
  }

  return (
    <>
      <h1>Create an account</h1>
      <p>The email address must be lowercase and no more than 100 characters long.</p>
      <form id="sign-up-form" onSubmit={handleSubmit}>
        <label htmlFor="sign-up-form-email-address-input">Email address</label>
        <input
          id="sign-up-form-email-address-input"
          name="email_address"
          type="email"
          required
          maxLength={100}
        />
        <button id="sign-up-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="sign-in-link" to="/sign-in" className="link-button">
        Sign in with an existing account
      </Link>
    </>
  );
}
