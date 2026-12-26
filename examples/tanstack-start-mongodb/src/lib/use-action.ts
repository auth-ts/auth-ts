import { AuthRequestError } from "@auth-ts/auth/client"
import { useState } from "react"
import { tooManyRequestsMessage, unexpectedErrorMessage } from "./messages"

export function useAction() {
  const [pending, setPending] = useState<string | null>(null)

  async function run(name: string, task: () => Promise<string | void>): Promise<void> {
    setPending(name)

    try {
      const message = await task()

      if (typeof message === "string") {
        alert(message)
      }
    } catch (error) {
      console.error(error)

      alert(
        error instanceof AuthRequestError && error.status === 429
          ? tooManyRequestsMessage
          : unexpectedErrorMessage
      )
    } finally {
      setPending(null)
    }
  }

  return { pending, run }
}
