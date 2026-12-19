import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { vi } from "vitest"

export interface StubGitHubIdentity {
  id?: number | string | null
  name?: string
  login?: string
  avatarURL?: string
  emails?: Array<{ email: string; primary: boolean; verified: boolean }>
  token?: string | null
  grant?: {
    refresh_token?: string
    expires_in?: number
    refresh_token_expires_in?: number
    scope?: string
  }
  refreshed?: {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    scope?: string
    error?: string
  }
  status?: { token?: number; profile?: number; emails?: number }
  headers?: {
    token?: Record<string, string>
    profile?: Record<string, string>
    emails?: Record<string, string>
  }
}

export function stubGitHub(identity: StubGitHubIdentity) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url

      if (url.includes("login/oauth/access_token")) {
        const refreshing = String(init?.body ?? "").includes(
          '"grant_type":"refresh_token"'
        )
        if (refreshing) {
          return jsonResponse(
            identity.refreshed ?? { access_token: "refreshed-token" },
            identity.status?.token,
            identity.headers?.token
          )
        }

        return jsonResponse(
          identity.token === null
            ? {}
            : {
                access_token: identity.token ?? "provider-token",
                ...identity.grant
              },
          identity.status?.token,
          identity.headers?.token
        )
      }

      if (url.endsWith("/user/emails")) {
        return jsonResponse(
          identity.emails ?? [],
          identity.status?.emails,
          identity.headers?.emails
        )
      }

      if (url.endsWith("api.github.com/user")) {
        return jsonResponse(
          {
            id: identity.id,
            name: identity.name ?? null,
            login: identity.login ?? "octocat",
            avatar_url: identity.avatarURL ?? null
          },
          identity.status?.profile,
          identity.headers?.profile
        )
      }

      throw new Error(`Unexpected fetch in test: ${url}`)
    })
}

export interface StubGoogleIdentity {
  sub: string
  email?: string
  emailVerified?: boolean
  hd?: string
  name?: string
  picture?: string
  token?: {
    issuer?: string
    audience?: string
    expiresIn?: number
    wrongKey?: boolean
    malformed?: boolean
    omit?: ReadonlyArray<"exp" | "iat" | "sub">
  }
  status?: { token?: number; jwks?: number }
  nonce?: string
}

const GOOGLE_KID = "test-google-kid"

// jose caches the JWKS across tests.
const googleSigningKeys = generateKeyPair("RS256", { extractable: true })
const strangerKeys = generateKeyPair("RS256", { extractable: true })

export function stubGoogle(identity: StubGoogleIdentity) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url

    if (url.includes("oauth2.googleapis.com/token")) {
      return jsonResponse(
        { id_token: await mintGoogleIdToken(identity) },
        identity.status?.token
      )
    }

    if (url.includes("googleapis.com/oauth2/v3/certs")) {
      const { publicKey } = await googleSigningKeys
      const jwk = await exportJWK(publicKey)
      return jsonResponse(
        { keys: [{ ...jwk, kid: GOOGLE_KID, alg: "RS256", use: "sig" }] },
        identity.status?.jwks
      )
    }

    throw new Error(`Unexpected fetch in test: ${url}`)
  })
}

async function mintGoogleIdToken(identity: StubGoogleIdentity) {
  const overrides = identity.token ?? {}
  if (overrides.malformed) return "not-a-jwt"

  const { privateKey } = await (overrides.wrongKey
    ? strangerKeys
    : googleSigningKeys)
  const now = Math.floor(Date.now() / 1000)
  const omitted = new Set(overrides.omit ?? [])

  const jwt = new SignJWT({
    ...(identity.email ? { email: identity.email } : {}),
    ...(identity.emailVerified === undefined
      ? {}
      : { email_verified: identity.emailVerified }),
    ...(identity.hd ? { hd: identity.hd } : {}),
    ...(identity.name ? { name: identity.name } : {}),
    ...(identity.picture ? { picture: identity.picture } : {}),
    ...(identity.nonce ? { nonce: identity.nonce } : {})
  })
    .setProtectedHeader({ alg: "RS256", kid: GOOGLE_KID })
    .setIssuer(overrides.issuer ?? "https://accounts.google.com")
    .setAudience(overrides.audience ?? "client-id")
  if (!omitted.has("sub")) jwt.setSubject(identity.sub)
  if (!omitted.has("iat")) jwt.setIssuedAt(now)
  if (!omitted.has("exp")) {
    jwt.setExpirationTime(now + (overrides.expiresIn ?? 3600))
  }

  return jwt.sign(privateKey)
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  })
}
