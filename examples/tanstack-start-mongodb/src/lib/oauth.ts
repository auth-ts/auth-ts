import { useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"
import { getErrorMessage } from "./messages"

export const oauthProviderNames: Record<string, string> = {
  google: "Google",
  github: "GitHub"
}

export function getEnabledOAuthProviders(): string[] {
  return [
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? ["google"] : []),
    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? ["github"] : [])
  ]
}

export function validateErrorSearch(search: Record<string, unknown>): { error?: string } {
  return typeof search.error === "string" ? { error: search.error } : {}
}

export function validateSigninSearch(search: Record<string, unknown>): {
  error?: string
  addAccount?: true
} {
  return { ...validateErrorSearch(search), ...(search.addAccount === true && { addAccount: true }) }
}

export function useErrorAlert(error: string | undefined): void {
  const navigate = useNavigate()

  useEffect(() => {
    if (error === undefined) {
      return
    }

    const timeout = setTimeout(() => {
      alert(getErrorMessage(error))

      void navigate({
        to: ".",
        search: (search) => ({ ...search, error: undefined }),
        replace: true
      })
    })

    return () => clearTimeout(timeout)
  }, [error])
}
