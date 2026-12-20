import { afterEach, describe, expect, it, vi } from "vitest"
import { deriveEncryptionKey, encrypt } from "../../src/lib/encrypt"
import { TEST_SECRET } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { action, errorCodeOf } from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow } from "../helpers/rows"

const credentials = { clientId: "client-id", clientSecret: "client-secret" }

afterEach(() => {
  vi.restoreAllMocks()
})

async function storedGrant(provider: "github" | "google") {
  const server = await createTestServer({
    providers: { github: credentials, google: credentials }
  })
  const { user, token } = await signInWithCode(server)
  const key = await deriveEncryptionKey(TEST_SECRET)
  const identity = required(
    await server.db.insert({
      table: "identities",
      values: {
        userId: user.id,
        provider,
        providerUserId: "provider-user",
        scope: "granted",
        accessToken: await encrypt(key, "spent-access-token"),
        accessTokenExpiresAt: new Date(Date.now() - 60_000),
        refreshToken: await encrypt(key, "stored-refresh-token"),
        refreshTokenExpiresAt: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    }),
    "identity"
  )
  const readToken = async (answer: () => Promise<Response>) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(answer)
    const response = await server.auth.handler(
      action("get_provider_access_token", { id: identity.id }, { token })
    )
    const stored = await selectRow(server.db, "identities", {
      id: { eq: identity.id }
    })

    return {
      status: response.status,
      errorCode: await errorCodeOf(response),
      stored
    }
  }

  return { identity, readToken }
}

const json =
  (body: unknown, status = 200) =>
  async () =>
    Response.json(body, { status })
const html = (status: number) => async () =>
  new Response("<html>Unicorn!</html>", {
    status,
    headers: { "content-type": "text/html" }
  })

type Answer = () => Promise<Response>
type Case = [
  "github" | "google",
  { dead: Answer; live: Array<[string, Answer]> }
]

describe.each<Case>([
  [
    "google",
    {
      dead: json(
        {
          error: "invalid_grant",
          error_description: "Token has been revoked."
        },
        400
      ),
      live: [
        ["invalid_request", json({ error: "invalid_request" }, 400)],
        ["invalid_client", json({ error: "invalid_client" }, 401)],
        ["unauthorized_client", json({ error: "unauthorized_client" }, 400)],
        ["an error page", html(400)],
        ["an unreadable 200", html(200)],
        ["a 200 without a token", json({})],
        ["an outage", json({ error: "internal_failure" }, 503)]
      ]
    }
  ],
  [
    "github",
    {
      dead: json({ error: "bad_refresh_token" }),
      live: [
        [
          "incorrect_client_credentials",
          json({ error: "incorrect_client_credentials" })
        ],
        ["unsupported_grant_type", json({ error: "unsupported_grant_type" })],
        ["an unreadable 200", html(200)],
        ["a 200 without a token", json({})],
        ["an outage", html(502)]
      ]
    }
  ]
])("refreshing a %s grant", (provider, { dead, live }) => {
  it.each(live)(
    "keeps the grant and answers provider_unavailable on %s",
    async (_, answer) => {
      const { identity, readToken } = await storedGrant(provider)

      const result = await readToken(answer)

      expect(result).toMatchObject({
        status: 502,
        errorCode: "provider_unavailable"
      })
      expect(result.stored).toEqual(identity)
    }
  )

  it("keeps the grant when the provider cannot be reached", async () => {
    const { identity, readToken } = await storedGrant(provider)

    const result = await readToken(async () => {
      throw new TypeError("fetch failed")
    })

    expect(result).toMatchObject({
      status: 502,
      errorCode: "provider_unavailable"
    })
    expect(result.stored).toEqual(identity)
  })

  it("clears the grant only when the provider says it is dead", async () => {
    const { readToken } = await storedGrant(provider)

    const result = await readToken(dead)

    expect(result).toMatchObject({
      status: 403,
      errorCode: "provider_reconnect_required"
    })
    expect(result.stored).toMatchObject({
      scope: null,
      accessToken: null,
      refreshToken: null
    })
  })
})
