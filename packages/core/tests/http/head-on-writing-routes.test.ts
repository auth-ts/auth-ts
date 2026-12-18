import { afterEach, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const GRANT = {
  id: 4242,
  emails: [{ email: "ada@example.com", primary: true, verified: true }],
  token: "provider-access-token",
  grant: { refresh_token: "provider-refresh-token", expires_in: 1 }
}

afterEach(() => {
  vi.restoreAllMocks()
})

type Auth = Awaited<ReturnType<typeof createTestServer>>["auth"]

async function callback(
  auth: Auth,
  method: "GET" | "HEAD",
  handle = auth.handler
) {
  const started = await auth.handler(
    request("POST", "/api/auth/sign-in/provider/github")
  )
  const stateCookie = required(
    readSetCookies(started).get(STATE_COOKIE),
    "state"
  ).value
  const { state } = decodeState(stateCookie)

  return handle(
    request(method, `/api/auth/callback/github?code=abc&state=${state}`, {
      cookies: { [STATE_COOKIE]: stateCookie }
    })
  )
}

it("refuses HEAD on the provider callback without running it", async () => {
  const { auth, db } = await createTestServer(OAUTH_OPTIONS)
  const network = stubGitHub(GRANT)

  for (const handle of [auth.handler, auth.handlers.callbackProvider]) {
    const response = await callback(auth, "HEAD", handle)

    expect(response.status).toBe(405)
    expect(response.headers.get("allow")).toBe("GET")
    expect(readRefreshCookie(response)).toBeUndefined()
  }
  expect(network).not.toHaveBeenCalled()
  expect(db.users()).toHaveLength(0)
  expect(db.rows("sessions")).toHaveLength(0)
})

it("refuses HEAD on a provider token read that may refresh it", async () => {
  const context = await createTestServer(OAUTH_OPTIONS)
  stubGitHub(GRANT)
  const signedIn = await callback(context.auth, "GET")
  vi.restoreAllMocks()
  const refreshToken = required(readRefreshCookie(signedIn), "refresh").value
  const identity = required(
    await selectRow(context.db, "identities", { provider: { eq: "github" } }),
    "identity"
  )
  const network = stubGitHub(GRANT)

  const response = await context.auth.handler(
    request("HEAD", `/api/auth/identities/${identity.id}/token`, {
      token: await mintToken(context.auth, refreshToken)
    })
  )

  expect(response.status).toBe(405)
  expect(response.headers.get("allow")).toBe("GET")
  expect(network).not.toHaveBeenCalled()
  expect(
    await selectRow(context.db, "identities", { id: { eq: identity.id } })
  ).toEqual(identity)
})

it("offers HEAD in Allow only where GET is read-only", async () => {
  const { auth } = await createTestServer({
    ...OAUTH_OPTIONS,
    jwks: { json: { keys: [] } }
  })

  const callbackPut = await auth.handler(
    request("PUT", "/api/auth/callback/github")
  )
  const jwksPut = await auth.handler(request("PUT", "/api/auth/jwks"))

  expect(callbackPut.headers.get("allow")).toBe("GET")
  expect(jwksPut.headers.get("allow")).toBe("GET, HEAD")
})
