import { useEffect, useState } from "react"
import { authClient } from "./auth-client"
import { getErrorMessage } from "./messages"

export function useUsernameAvailability(
  username: string,
  currentUsername: string | null,
  takenUsername: string
): string {
  const [message, setMessage] = useState("")

  useEffect(() => {
    setMessage("")

    if (username === "" || username.toLowerCase() === currentUsername) {
      return
    }

    if (username === takenUsername) {
      setMessage(getErrorMessage("username_already_used"))
      return
    }

    let outdated = false

    async function checkAvailability() {
      const result = await authClient.sendAction("check_username_availability", { username })

      if (outdated) {
        return
      }

      if (!result.ok) {
        setMessage(getErrorMessage(result.errorCode))
      } else if (result.values.available) {
        setMessage("This username is available.")
      } else {
        setMessage(getErrorMessage("username_already_used"))
      }
    }

    const timeout = setTimeout(() => void checkAvailability().catch(console.error), 300)

    return () => {
      outdated = true
      clearTimeout(timeout)
    }
  }, [username, currentUsername, takenUsername])

  return message
}
