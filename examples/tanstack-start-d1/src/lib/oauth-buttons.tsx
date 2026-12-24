import { authClient } from "./auth-client"
import { getErrorMessage } from "./messages"
import { oauthProviderNames } from "./oauth"
import { useAction } from "./use-action"

export function OAuthButtons({
  providers,
  addAccount,
  isRememberMeChecked
}: {
  providers: string[]
  addAccount: true | undefined
  isRememberMeChecked: () => boolean
}) {
  const { pending, run } = useAction()

  function handleSignIn(provider: string) {
    void run(provider, async () => {
      const result = await authClient.sendAction("start_oauth_signin", {
        provider,
        redirectURL: "/account",
        errorURL: addAccount ? "/sign-in?addAccount=true" : "/sign-in",
        rememberMe: isRememberMeChecked()
      })

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      window.location.href = result.values.authorizationURL
    })
  }

  return providers.map((provider) => (
    <button
      key={provider}
      className="oauth-button link-button"
      disabled={pending !== null}
      onClick={() => handleSignIn(provider)}
    >
      Sign in with {oauthProviderNames[provider]}
    </button>
  ))
}
