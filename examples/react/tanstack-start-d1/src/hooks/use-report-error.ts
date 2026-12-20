import { isAuthError } from "@auth-ts/core/client"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Notice } from "../components/notice"

export const UNEXPECTED = "An unexpected error occurred. Please try again."

export function useReportError() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return async (error: unknown, show: (notice: Notice) => void) => {
    if (
      isAuthError(error) &&
      error.errorCode === "invalid_auth_session_token"
    ) {
      await navigate({ to: "/login", search: { error: "sessionExpired" } })
      await queryClient.resetQueries()
      return
    }
    show(
      isAuthError(error)
        ? {
            text:
              /^invalid_\w+_session_token$/.test(error.errorCode) ||
              error.errorCode === "session_mismatch"
                ? "Your session has expired."
                : error.message,
            tone: "error",
            requestId: error.requestId
          }
        : { text: UNEXPECTED, tone: "error" }
    )
  }
}
