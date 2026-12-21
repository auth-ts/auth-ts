import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { auth } from "../../lib/auth";
import { deleteCookie, sendActionRequest } from "../../lib/client";
import { getErrorMessage } from "../../lib/messages";
import { resolvePage } from "../../lib/page";
import { useAction } from "../../lib/use-action";
import stylesheet from "../../styles/delete_account_confirm.css?url";

const loadPage = createServerFn().handler(async () =>
  resolvePage(await auth.pages.deleteAccountConfirm(getRequest())),
);

export const Route = createFileRoute("/delete-account/confirm")({
  head: () => ({
    meta: [{ title: "Delete your account | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }],
  }),
  loader: () => loadPage(),
  component: DeleteAccountConfirmPage,
});

function DeleteAccountConfirmPage() {
  const { authSessionToken, accountDeletionSessionToken } = Route.useLoaderData();
  const navigate = useNavigate();
  const { pending, run } = useAction();

  function send(action: "confirm_account_deletion" | "cancel_account_deletion") {
    void run(action, async () => {
      const result = await sendActionRequest(action, {
        authSessionToken,
        accountDeletionSessionToken,
      });
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          deleteCookie("auth_session_token");
          deleteCookie("account_deletion_session_token");
          alert("Your session has expired.");
          await navigate({ to: "/sign-in" });
          return;
        }
        if (
          result.errorCode === "invalid_account_deletion_session_token" ||
          result.errorCode === "session_mismatch"
        ) {
          deleteCookie("account_deletion_session_token");
          alert("Your session has expired.");
          await navigate({ to: "/account" });
          return;
        }
        return getErrorMessage(result.errorCode);
      }
      deleteCookie("account_deletion_session_token");
      if (action === "confirm_account_deletion") {
        deleteCookie("auth_session_token");
        await navigate({ to: "/" });
        return;
      }
      await navigate({ to: "/account" });
    });
  }

  return (
    <>
      <h1>Delete your account</h1>
      <p>
        Are you sure you want to delete your account? This action is permanent and cannot be undone.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={() => send("confirm_account_deletion")}
        >
          Delete account
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => send("cancel_account_deletion")}
        >
          Cancel
        </button>
      </div>
    </>
  );
}
