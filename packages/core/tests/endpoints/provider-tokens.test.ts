import { afterEach, describe, expect, it, vi } from "vitest"
import { decrypt, deriveEncryptionKey } from "../../src/lib/encrypt"
import { buildOpenAPIDocument } from "../../src/openapi/build-document"
import type { JsonSchema } from "../../src/openapi/json-schema"
import { TEST_SECRET } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { holdMicroseconds, selectRow } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const verifiedEmails = (email: string) => [
  { email, primary: true, verified: true }
]

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

type TestContext = Awaited<ReturnType<typeof createTestServer>>

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })

  return { open, opened }
}

/** A stored token, decrypted. */
async function plain(stored: string | null | undefined) {
  return decrypt(
    await deriveEncryptionKey(TEST_SECRET),
    required(stored, "stored token")
  )
}

async function callbackFromGitHub(
  context: TestContext,
  identity: Parameters<typeof stubGitHub>[0]
) {
  const startResponse = await context.auth.handler(
    request("POST", "/api/auth/sign-in/provider/github")
  )
  const stateCookie = required(
    readSetCookies(startResponse).get(STATE_COOKIE),
    "state"
  ).value
  const { state } = decodeState(stateCookie)

  stubGitHub(identity)
  const callbackResponse = await context.auth.handler(
    request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
      cookies: { [STATE_COOKIE]: stateCookie }
    })
  )
  vi.restoreAllMocks()

  return callbackResponse
}

/** Signs in through GitHub, returning the refresh cookie and the identity row. */
async function signInWithGitHub(
  context: TestContext,
  identity: Parameters<typeof stubGitHub>[0]
) {
  const callbackResponse = await callbackFromGitHub(context, identity)

  const refreshToken = required(
    readRefreshCookie(callbackResponse),
    "refresh"
  ).value
  const stored = required(
    await selectRow(context.db, "identities", { provider: { eq: "github" } }),
    "identity"
  )

  return { refreshToken, identity: stored }
}

const GRANT = {
  id: 4242,
  emails: verifiedEmails("ada@example.com"),
  token: "provider-access-token",
  grant: {
    refresh_token: "provider-refresh-token",
    expires_in: 3600,
    scope: "read:user user:email repo"
  }
}

describe("storing a provider grant", () => {
  it("stores the tokens encrypted, never as the provider sent them", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)

    expect(await plain(identity.accessToken)).toBe("provider-access-token")
    expect(await plain(identity.refreshToken)).toBe("provider-refresh-token")
    expect(JSON.stringify(context.db.rows("identities"))).not.toContain(
      "provider-access-token"
    )
    expect(JSON.stringify(context.db.rows("identities"))).not.toContain(
      "provider-refresh-token"
    )
  })

  it("encrypts under a fresh nonce, so equal tokens never store equal", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const first = await signInWithGitHub(context, GRANT)
    const second = await signInWithGitHub(context, GRANT)

    expect(second.identity.accessToken).not.toBe(first.identity.accessToken)
    expect(await plain(second.identity.accessToken)).toBe(
      await plain(first.identity.accessToken)
    )
  })

  it("records the granted scope and the expiry, which are not secrets", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)

    expect(identity.scope).toBe("read:user user:email repo")
    expect(identity.accessTokenExpiresAt?.getTime()).toBeGreaterThan(Date.now())
  })

  it("refreshes the stored grant on a later sign-in, label unchanged", async () => {
    // The label is what the old update was keyed on, so a sign-in that changes
    // nothing about the name is exactly the case a token write can be lost in.
    const context = await createTestServer(OAUTH_OPTIONS)
    const first = await signInWithGitHub(context, GRANT)

    const second = await signInWithGitHub(context, {
      ...GRANT,
      token: "second-access-token",
      grant: { ...GRANT.grant, refresh_token: "second-refresh-token" }
    })

    expect(second.identity.id).toBe(first.identity.id)
    expect(await plain(second.identity.accessToken)).toBe("second-access-token")
    expect(await plain(second.identity.refreshToken)).toBe(
      "second-refresh-token"
    )
  })

  it("gives up a reconnect after three tries when lt on updatedAt never matches", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)
    let attempts = 0
    const broken = await createTestServer({
      ...OAUTH_OPTIONS,
      database: {
        ...context.db,
        update: async (query) => {
          if (query.table !== "identities" || !("updatedAt" in query.where)) {
            return context.db.update(query)
          }
          attempts += 1

          return []
        }
      }
    })

    const response = await callbackFromGitHub(broken, {
      ...GRANT,
      token: "reconnected-access-token"
    })

    expect(response.status).toBe(302)
    expect(
      new URL(
        required(response.headers.get("location"), "location")
      ).searchParams.get("error")
    ).toBe("providerConflict")
    expect(attempts).toBe(3)
    expect(
      await selectRow(context.db, "identities", { id: { eq: identity.id } })
    ).toEqual(identity)
  })

  it.each([false, true])(
    "replaces access expiry on a later sign-in, rotating refresh token %s",
    async (rotate) => {
      const context = await createTestServer(OAUTH_OPTIONS)
      const first = await signInWithGitHub(context, {
        ...GRANT,
        grant: {
          ...GRANT.grant,
          expires_in: 1,
          refresh_token_expires_in: 86400
        }
      })
      const originalRefreshExpiry = first.identity.refreshTokenExpiresAt
      const second = await signInWithGitHub(context, {
        ...GRANT,
        token: "replacement-access-token",
        grant: rotate ? { refresh_token: "replacement-refresh-token" } : {}
      })

      expect(second.identity.id).toBe(first.identity.id)
      expect(await plain(second.identity.accessToken)).toBe(
        "replacement-access-token"
      )
      expect(second.identity.accessTokenExpiresAt).toBeNull()
      expect(await plain(second.identity.refreshToken)).toBe(
        rotate ? "replacement-refresh-token" : "provider-refresh-token"
      )
      expect(second.identity.refreshTokenExpiresAt).toEqual(
        rotate ? null : originalRefreshExpiry
      )
      const fetchSpy = vi.spyOn(globalThis, "fetch")
      const response = await context.auth.handler(
        request("GET", `/api/auth/identities/${second.identity.id}/token`, {
          token: await mintToken(context.auth, second.refreshToken)
        })
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        token: "replacement-access-token",
        expiresAt: null,
        scope: GRANT.grant.scope
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )
})

describe("GET /identities/:id/token", () => {
  const tokenRequest = async (
    context: TestContext,
    refreshToken: string,
    id: string
  ) =>
    context.auth.handler(
      request("GET", `/api/auth/identities/${id}/token`, {
        token: await mintToken(context.auth, refreshToken)
      })
    )

  it.each([false, true])(
    "matches stored provider metadata with the schema, dated %s",
    async (dated) => {
      const context = await createTestServer(OAUTH_OPTIONS)
      const { refreshToken, identity } = await signInWithGitHub(context, {
        ...GRANT,
        grant: dated ? GRANT.grant : {}
      })
      const fetchSpy = vi.spyOn(globalThis, "fetch")
      const response = await tokenRequest(context, refreshToken, identity.id)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        token: GRANT.token,
        expiresAt: dated ? identity.accessTokenExpiresAt?.toISOString() : null,
        scope: dated ? GRANT.grant.scope : null
      })
      const schemas = buildOpenAPIDocument(context.auth.config).components
        .schemas as Record<string, JsonSchema>
      const schema = required(schemas.ProviderToken, "provider schema")
      expect(schema.required).toEqual(["token", "expiresAt", "scope"])
      expect(schema.properties?.expiresAt).toMatchObject({
        oneOf: [{ type: "string", format: "date-time" }, { type: "null" }]
      })
      expect(schema.properties?.scope).toMatchObject({
        oneOf: [{ type: "string" }, { type: "null" }]
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    "clears replaced access expiry and avoids a second refresh, scope known %s",
    async (knownScope) => {
      const context = await createTestServer(OAUTH_OPTIONS)
      const { refreshToken, identity } = await signInWithGitHub(context, {
        ...GRANT,
        grant: {
          refresh_token: GRANT.grant.refresh_token,
          refresh_token_expires_in: 86400,
          expires_in: 1,
          ...(knownScope ? { scope: GRANT.grant.scope } : {})
        }
      })
      const expiry = new Date(Date.now() - 60000)
      await context.db.update({
        table: "identities",
        where: { id: { eq: identity.id } },
        values: { accessTokenExpiresAt: expiry }
      })
      const before = required(
        await selectRow(context.db, "identities", {
          id: { eq: identity.id }
        }),
        "original grant"
      )
      const fetchSpy = stubGitHub({
        ...GRANT,
        refreshed: { access_token: "fresh-access-token" }
      })
      const expected = {
        token: "fresh-access-token",
        expiresAt: null,
        scope: knownScope ? GRANT.grant.scope : null
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await tokenRequest(context, refreshToken, identity.id)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(expected)
      }
      const stored = required(
        await selectRow(context.db, "identities", {
          id: { eq: identity.id }
        }),
        "stored grant"
      )
      expect(await plain(stored.accessToken)).toBe(expected.token)
      expect(stored.accessTokenExpiresAt).toBeNull()
      expect(stored.refreshToken).toBe(before.refreshToken)
      expect(stored.refreshTokenExpiresAt).toEqual(before.refreshTokenExpiresAt)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    }
  )

  it("clears the old expiry when the refresh token rotates without expiry", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1, refresh_token_expires_in: 86400 }
    })
    stubGitHub({
      ...GRANT,
      refreshed: {
        access_token: "fresh-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600
      }
    })
    const response = await tokenRequest(context, refreshToken, identity.id)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { expiresAt: string; scope: string }
    const stored = required(
      await selectRow(context.db, "identities", {
        id: { eq: identity.id }
      }),
      "stored grant"
    )
    expect(await plain(stored.refreshToken)).toBe("rotated-refresh-token")
    expect(stored.refreshTokenExpiresAt).toBeNull()
    expect(stored.accessTokenExpiresAt?.toISOString()).toBe(body.expiresAt)
    expect(body.scope).toBe(GRANT.grant.scope)
  })

  it("returns the stored token without calling the provider", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, GRANT)
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    const response = await tokenRequest(context, refreshToken, identity.id)
    const body = (await response.json()) as { token: string; scope: string }

    expect(response.status).toBe(200)
    expect(body.token).toBe("provider-access-token")
    expect(body.scope).toBe("read:user user:email repo")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("refreshes a spent token and writes the new grant back", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1 }
    })
    stubGitHub({
      ...GRANT,
      refreshed: {
        access_token: "refreshed-access-token",
        expires_in: 3600,
        scope: "read:user user:email repo"
      }
    })

    const response = await tokenRequest(context, refreshToken, identity.id)
    const body = (await response.json()) as { token: string }

    expect(body.token).toBe("refreshed-access-token")
    const stored = required(
      await selectRow(context.db, "identities", {
        id: { eq: identity.id }
      }),
      "identity"
    )
    expect(await plain(stored.accessToken)).toBe("refreshed-access-token")
  })

  it("stores a refreshed grant on a row stamped in microseconds", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1 }
    })
    holdMicroseconds(context.db)
    stubGitHub({
      ...GRANT,
      refreshed: {
        access_token: "refreshed-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600
      }
    })

    await tokenRequest(context, refreshToken, identity.id)

    const stored = required(
      await selectRow(context.db, "identities", { id: { eq: identity.id } }),
      "identity"
    )
    expect(await plain(stored.accessToken)).toBe("refreshed-access-token")
    expect(await plain(stored.refreshToken)).toBe("rotated-refresh-token")
  })

  it("stores a rotated refresh token, so the next refresh still works", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1 }
    })
    stubGitHub({
      ...GRANT,
      refreshed: {
        access_token: "refreshed-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600
      }
    })

    await tokenRequest(context, refreshToken, identity.id)

    const stored = required(
      await selectRow(context.db, "identities", {
        id: { eq: identity.id }
      }),
      "identity"
    )
    expect(await plain(stored.refreshToken)).toBe("rotated-refresh-token")
  })

  it("clears the grant and asks for a reconnect once the provider forgets it", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1 }
    })
    // GitHub reports a dead grant as a 200 with no access token in it.
    stubGitHub({ ...GRANT, refreshed: {} })

    const response = await tokenRequest(context, refreshToken, identity.id)

    expect(response.status).toBe(403)
    expect(((await response.json()) as { code: string }).code).toBe(
      "providerReconnectRequired"
    )
    const stored = required(
      await selectRow(context.db, "identities", { id: { eq: identity.id } }),
      "identity"
    )
    expect(stored).toMatchObject({
      scope: null,
      accessToken: null,
      accessTokenExpiresAt: null,
      refreshToken: null,
      refreshTokenExpiresAt: null
    })
  })

  describe.each([false, true])(
    "concurrent refreshes, clock frozen %s",
    (frozen) => {
      const ROTATED = {
        access_token: "fresh-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600
      }

      async function expiredGrant() {
        if (frozen) vi.setSystemTime(new Date())
        const context = await createTestServer(OAUTH_OPTIONS)
        const { refreshToken, identity } = await signInWithGitHub(context, {
          ...GRANT,
          grant: { ...GRANT.grant, expires_in: 1 }
        })
        const token = await mintToken(context.auth, refreshToken)
        const stored = async () =>
          required(
            await selectRow(context.db, "identities", {
              id: { eq: identity.id }
            }),
            "identity"
          )
        const answers: Array<(body: object) => void> = []
        const hold = () =>
          vi.spyOn(globalThis, "fetch").mockImplementation(
            () =>
              new Promise((resolve) => {
                answers.push((body) => resolve(Response.json(body)))
              })
          )
        const read = async () => {
          const response = context.auth.handler(
            request("GET", `/api/auth/identities/${identity.id}/token`, {
              token
            })
          )
          const asked = answers.length
          await vi.waitFor(() => expect(answers).toHaveLength(asked + 1))

          return { response }
        }
        const answer = (index: number, body: object) =>
          required(answers[index], "pending refresh")(body)

        return { context, identity, stored, hold, read, answer }
      }

      const body = async (read: { response: Promise<Response> }) => {
        const settled = await read.response
        return {
          status: settled.status,
          ...((await settled.json()) as { token?: string; code?: string })
        }
      }

      it("keeps a rotated grant when the other refresh is refused afterwards", async () => {
        const { stored, hold, read, answer } = await expiredGrant()
        hold()
        const first = await read()
        const second = await read()

        answer(0, ROTATED)
        expect(await body(first)).toMatchObject({
          status: 200,
          token: "fresh-access-token"
        })
        answer(1, {})

        expect(await body(second)).toMatchObject({
          status: 200,
          token: "fresh-access-token"
        })
        expect(await plain((await stored()).accessToken)).toBe(
          "fresh-access-token"
        )
        expect(await plain((await stored()).refreshToken)).toBe(
          "rotated-refresh-token"
        )
      })

      it("keeps a rotated grant when the other refresh was refused first", async () => {
        const { stored, hold, read, answer } = await expiredGrant()
        hold()
        const first = await read()
        const second = await read()

        answer(0, {})
        expect(await body(first)).toMatchObject({
          status: 403,
          code: "providerReconnectRequired"
        })
        expect((await stored()).refreshToken).toBeNull()
        answer(1, ROTATED)

        expect(await body(second)).toMatchObject({
          status: 200,
          token: "fresh-access-token"
        })
        expect((await stored()).scope).toBe(GRANT.grant.scope)
        expect(await plain((await stored()).accessToken)).toBe(
          "fresh-access-token"
        )
        expect(await plain((await stored()).refreshToken)).toBe(
          "rotated-refresh-token"
        )
      })

      it("answers a second rotation with the grant already stored", async () => {
        const { stored, hold, read, answer } = await expiredGrant()
        hold()
        const first = await read()
        const second = await read()

        answer(0, ROTATED)
        await first.response
        const winner = await stored()
        answer(1, {
          access_token: "later-access-token",
          refresh_token: "later-refresh-token",
          expires_in: 3600
        })

        expect(await body(second)).toMatchObject({
          status: 200,
          token: "fresh-access-token"
        })
        expect(await stored()).toEqual(winner)
      })

      const STALE = [false, true].flatMap((rotated) => [
        { rotated, verdict: "refused", refreshed: {} },
        { rotated, verdict: "answered", refreshed: ROTATED }
      ])

      it.each(STALE)(
        "leaves a reconnected grant alone when a stale refresh is $verdict, refresh token rotated $rotated",
        async ({ rotated, refreshed }) => {
          const { context, stored, hold, read, answer } = await expiredGrant()
          hold()
          const stale = await read()
          const { refresh_token, ...kept } = GRANT.grant
          await signInWithGitHub(context, {
            ...GRANT,
            token: "reconnected-access-token",
            grant: rotated
              ? { ...kept, refresh_token: "reconnected-refresh-token" }
              : kept
          })
          const reconnected = await stored()
          expect(await plain(reconnected.refreshToken)).toBe(
            rotated ? "reconnected-refresh-token" : refresh_token
          )

          answer(0, refreshed)

          expect(await body(stale)).toMatchObject({
            status: 200,
            token: "reconnected-access-token"
          })
          expect(await stored()).toEqual(reconnected)
        }
      )

      it.each(STALE)(
        "leaves a refreshed grant alone when a stale refresh is $verdict, refresh token rotated $rotated",
        async ({ rotated, verdict }) => {
          const { stored, hold, read, answer } = await expiredGrant()
          hold()
          const first = await read()
          const stale = await read()

          const { refresh_token, ...kept } = ROTATED
          answer(0, rotated ? ROTATED : kept)
          await first.response
          const winner = await stored()
          expect(await plain(winner.refreshToken)).toBe(
            rotated ? refresh_token : GRANT.grant.refresh_token
          )
          answer(
            1,
            verdict === "refused"
              ? {}
              : { ...ROTATED, access_token: "later-access-token" }
          )

          expect(await body(stale)).toMatchObject({
            status: 200,
            token: "fresh-access-token"
          })
          expect(await stored()).toEqual(winner)
        }
      )

      it("leaves a reconnect alone when a refresh was written while it linked", async () => {
        const { context, stored, hold, read, answer } = await expiredGrant()
        const update = context.db.update.bind(context.db)
        const linking = gate()
        const refreshed = gate()
        let held = false
        vi.spyOn(context.db, "update").mockImplementation(async (query) => {
          if (query.table === "identities" && !held) {
            held = true
            linking.open()
            await refreshed.opened
          }

          return update(query)
        })
        const { refresh_token, ...kept } = GRANT.grant
        const reconnect = signInWithGitHub(context, {
          ...GRANT,
          token: "reconnected-access-token",
          grant: kept
        })
        await linking.opened
        hold()
        const first = await read()
        answer(0, { access_token: "fresh-access-token", expires_in: 1 })
        expect(await body(first)).toMatchObject({
          status: 200,
          token: "fresh-access-token"
        })
        const stale = await read()
        refreshed.open()
        await reconnect
        const reconnected = await stored()
        expect(await plain(reconnected.accessToken)).toBe(
          "reconnected-access-token"
        )
        expect(await plain(reconnected.refreshToken)).toBe(refresh_token)

        answer(1, {})

        expect(await body(stale)).toMatchObject({
          status: 200,
          token: "reconnected-access-token"
        })
        expect(await stored()).toEqual(reconnected)
      })

      it("answers notFound when the identity went away mid-refresh", async () => {
        const { context, identity, hold, read, answer } = await expiredGrant()
        hold()
        const stale = await read()
        await context.db.delete({
          table: "identities",
          where: { id: { eq: identity.id } }
        })

        answer(0, ROTATED)

        expect(await body(stale)).toMatchObject({ status: 404 })
        expect(context.db.rows("identities")).toEqual([])
      })

      it("asks both for a reconnect when the grant is dead", async () => {
        const { stored, hold, read, answer } = await expiredGrant()
        hold()
        const first = await read()
        const second = await read()

        answer(0, {})
        answer(1, {})

        for (const response of [first, second]) {
          expect(await body(response)).toMatchObject({
            status: 403,
            code: "providerReconnectRequired"
          })
        }
        expect(await stored()).toMatchObject({
          accessToken: null,
          refreshToken: null
        })
      })
    }
  )

  it("asks for a reconnect when there was never a refresh token", async () => {
    // A classic OAuth App: one non-expiring access token and nothing to refresh
    // with. Fine until the token is revoked, and unrecoverable after.
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      id: 4242,
      emails: verifiedEmails("ada@example.com"),
      token: "provider-access-token"
    })
    await context.db.update({
      table: "identities",
      where: { id: { eq: identity.id } },
      values: { accessToken: null }
    })

    const response = await tokenRequest(context, refreshToken, identity.id)

    expect(response.status).toBe(403)
  })

  it("fails rather than hand over a token it cannot decrypt", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, GRANT)
    await context.db.update({
      table: "identities",
      where: { id: { eq: identity.id } },
      values: { accessToken: "stored-in-plain-text" }
    })

    const response = await tokenRequest(context, refreshToken, identity.id)

    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("stored-in-plain-text")
    await expect(
      context.auth.getProviderToken({
        id: identity.id,
        token: await mintToken(context.auth, refreshToken)
      })
    ).rejects.toThrow(/AUTH_SECRET/)
  })

  it("fails rather than refresh with a token another secret encrypted", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, {
      ...GRANT,
      grant: { ...GRANT.grant, expires_in: 1 }
    })
    const other = await createTestServer({
      ...OAUTH_OPTIONS,
      database: context.db,
      secret: "another-secret-0123456789abcdefghijklmnop"
    })
    const fetchSpy = stubGitHub({ ...GRANT, refreshed: {} })

    const response = await tokenRequest(other, refreshToken, identity.id)

    expect(response.status).toBe(500)
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect(
      other.auth.getProviderRefreshToken(identity.id)
    ).rejects.toThrow(/AUTH_SECRET/)
  })

  it("404s on someone else's identity, so ids cannot be probed", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "grace@example.com" }
      })
    )
    const verified = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        }
      })
    )
    const { token } = (await verified.json()) as { token: string }

    const response = await context.auth.handler(
      request("GET", `/api/auth/identities/${identity.id}/token`, { token })
    )

    expect(response.status).toBe(404)
  })

  it("refuses an unauthenticated caller", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)

    const response = await context.auth.handler(
      request("GET", `/api/auth/identities/${identity.id}/token`)
    )

    expect(response.status).toBe(401)
  })

  it("refuses a token whose session was signed out", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const { refreshToken, identity } = await signInWithGitHub(context, GRANT)
    const token = await mintToken(context.auth, refreshToken)

    await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        token,
        body: { scope: "global" }
      })
    )

    const response = await context.auth.handler(
      request("GET", `/api/auth/identities/${identity.id}/token`, { token })
    )

    expect(context.db.sessions()).toHaveLength(0)
    expect(response.status).toBe(401)

    // The token itself is still live.
    expect(await context.auth.verifyToken(token)).toBeTruthy()
  })
})

describe("getProviderRefreshToken", () => {
  it("decrypts the durable half for server-side callers only", async () => {
    // Server-only by construction: there is no route that serves this, which is
    // the point of it not being in the registry.
    const context = await createTestServer(OAUTH_OPTIONS)
    const { identity } = await signInWithGitHub(context, GRANT)

    expect(await context.auth.getProviderRefreshToken(identity.id)).toBe(
      "provider-refresh-token"
    )
    expect(
      await context.auth.getProviderRefreshToken("no-such-identity")
    ).toBeNull()
  })
})
