import { createServerFn } from "@tanstack/react-start"
import { auth } from "./auth"

export const getGitHubEnabled = createServerFn().handler(
  () => "github" in auth.config.providers
)
