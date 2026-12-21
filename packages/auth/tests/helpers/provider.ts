import { createHash } from "node:crypto"
import type { OAuthProvider, OAuthUser } from "../../src/index"

const providerURL = "https://acme.test"

export interface ProviderServer {
  config: OAuthProvider
  // The form fields and headers of every request to the token endpoint.
  tokenRequests: { body: Record<string, string>; authorization: string | null }[]
  // What the token endpoint adds to its response.
  tokenResponse: Record<string, unknown>
  // Answers the next request to the token endpoint instead of the provider.
  nextTokenResponse: (() => Response) | null
  // Signs in at the provider, and returns the URL it sends the browser to.
  authorize(authorizationURL: string, user?: Partial<OAuthUser>): string
  deny(authorizationURL: string, error?: string): string
  fetch(url: string, init?: RequestInit): Promise<Response>
}

export const providerUser: OAuthUser = {
  id: "1234",
  label: "octocat",
  emailAddress: "user@example.com",
  emailAddressVerified: true
}

// A provider that checks what a real one does: the client, the redirect URL and PKCE.
export function createProviderServer(): ProviderServer {
  const codes = new Map<string, { params: URLSearchParams; user: OAuthUser }>()
  const users = new Map<string, OAuthUser>()
  let codeCount = 0
  let tokenCount = 0

  function getCallbackURL(authorizationURL: string, params: Record<string, string>): string {
    const { searchParams } = new URL(authorizationURL)
    const callbackURL = new URL(searchParams.get("redirect_uri")!)

    for (const [name, value] of Object.entries({ ...params, state: searchParams.get("state")! })) {
      callbackURL.searchParams.set(name, value)
    }

    return callbackURL.href
  }

  function issueTokens(user: OAuthUser): Response {
    const accessToken = `access-token-${++tokenCount}`
    users.set(accessToken, user)

    return Response.json({
      access_token: accessToken,
      token_type: "bearer",
      ...provider.tokenResponse
    })
  }

  function getTokenResponse(body: URLSearchParams): Response {
    if (provider.nextTokenResponse !== null) {
      const response = provider.nextTokenResponse()
      provider.nextTokenResponse = null
      return response
    }

    if (body.get("grant_type") === "refresh_token") {
      return issueTokens(providerUser)
    }

    const code = codes.get(body.get("code")!)
    codes.delete(body.get("code")!)

    const challenge = createHash("sha256").update(body.get("code_verifier")!).digest("base64url")

    if (
      code === undefined ||
      code.params.get("code_challenge") !== challenge ||
      code.params.get("redirect_uri") !== body.get("redirect_uri")
    ) {
      return Response.json({ error: "invalid_grant" }, { status: 400 })
    }

    return issueTokens(code.user)
  }

  const provider: ProviderServer = {
    config: {
      clientId: "client-id",
      clientSecret: "client-secret",
      authorizationURL: `${providerURL}/authorize`,
      tokenURL: `${providerURL}/token`,
      scopes: ["profile", "email"],
      async getUser(accessToken) {
        const response = await fetch(`${providerURL}/user`, {
          headers: { Authorization: `Bearer ${accessToken}` }
        })

        if (!response.ok) {
          throw new Error(`the user endpoint returned ${response.status}`)
        }

        return (await response.json()) as OAuthUser
      }
    },
    tokenRequests: [],
    tokenResponse: {},
    nextTokenResponse: null,
    authorize(authorizationURL, user = {}) {
      const params = new URL(authorizationURL).searchParams
      const code = `code-${++codeCount}`
      codes.set(code, { params, user: { ...providerUser, ...user } })
      return getCallbackURL(authorizationURL, { code })
    },
    deny: (authorizationURL, error = "access_denied") =>
      getCallbackURL(authorizationURL, { error }),
    async fetch(url, init) {
      const headers = new Headers(init?.headers)
      const { pathname } = new URL(url)

      if (pathname === "/token") {
        const body = init!.body as URLSearchParams

        provider.tokenRequests.push({
          body: Object.fromEntries(body),
          authorization: headers.get("Authorization")
        })

        return getTokenResponse(body)
      }

      const user = users.get(headers.get("Authorization")!.replace("Bearer ", ""))
      return user === undefined ? new Response(null, { status: 401 }) : Response.json(user)
    }
  }

  return provider
}

// Holds back the next response with the provider's user.
export function holdProfileResponse(provider: ProviderServer): {
  started: Promise<void>
  finish: () => void
} {
  const fetch = provider.fetch.bind(provider)
  const { promise: started, resolve: start } = Promise.withResolvers<void>()
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
  let held = false

  provider.fetch = async (url, init) => {
    const response = await fetch(url, init)

    if (url.endsWith("/user") && !held) {
      held = true
      start()
      await finished
    }

    return response
  }

  return { started, finish }
}
