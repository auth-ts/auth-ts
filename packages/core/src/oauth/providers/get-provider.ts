import type {
  ProviderCredentials,
  ProvidersOptions
} from "../../core/auth-options"
import { github } from "./github"
import { google } from "./google"
import type { OAuthProvider } from "./oauth-provider"

const PROVIDERS: Record<string, OAuthProvider> = { github, google }

/** Own properties only, so `constructor` 404s. */
export function getProvider(providers: ProvidersOptions, name: string) {
  if (!Object.hasOwn(PROVIDERS, name) || !Object.hasOwn(providers, name)) {
    return undefined
  }

  const credentials = (
    providers as Record<string, ProviderCredentials | undefined>
  )[name]
  const provider = PROVIDERS[name]
  if (!credentials || !provider) return undefined

  return { provider, credentials }
}
