import type { AuthSession, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { resolveLocale } from "../http/resolve-locale"
import { defer } from "../lib/defer"

/** Sends a sign-in notice; never throws. */
export function notifySignedIn(
  internals: AuthInternals,
  {
    user,
    session,
    headers
  }: { user: AuthUser; session: AuthSession; headers: Headers }
) {
  const send = internals.config.email?.sendSignedInNotification
  if (!send || !user.emailAddress) return

  return defer(
    internals,
    "signed-in notification",
    Promise.resolve().then(async () => {
      await send({
        emailAddress: user.emailAddress as string,
        user,
        session,
        locale: resolveLocale(
          headers.get("accept-language"),
          internals.config.localization
        ),
        headers
      })
      internals.log.info("requestEmail", {
        emailAddress: user.emailAddress,
        emailType: "signedInNotification"
      })
    })
  )
}
