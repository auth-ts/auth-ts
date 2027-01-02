import { AuthRequestError } from "@auth-ts/auth/client"

export async function runAction(
  task: () => Promise<string | void>,
  unconfirmedMessage = "We couldn't confirm that this worked. Reload the page and check before you try again."
) {
  try {
    const message = await task()
    if (message) alert(message)
  } catch (error) {
    console.error(error)

    alert(
      error instanceof AuthRequestError && error.status === 429
        ? "Too many requests. Wait a moment and try again."
        : unconfirmedMessage
    )
  }
}
