import { afterEach, describe, expect, it, vi } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import {
  action,
  errorCodeOf,
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { loseClaim, selectRows } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" },
    google: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

const errorOf = (response: Response) =>
  new URL(
    required(response.headers.get("location"), "location"),
    "https://app.example.com"
  ).searchParams.get("error")

const events = (server: TestServer, message: string) =>
  server.logCalls.filter((call) => call.message === message)

const checks = (server: TestServer) =>
  server.db.rows("verifications").filter((row) => row.verifyingActionId)

const flowRow = (server: TestServer, verifyingAction: string) =>
  server.db
    .rows("verifications")
    .find(
      (row) => row.verifyingAction === verifyingAction && !row.verifyingActionId
    )

async function linkGitHub(
  server: TestServer,
  userId: string,
  providerUserId = "4242"
) {
  await server.db.insert({
    table: "identities",
    values: {
      userId,
      provider: "github",
      providerUserId,
      label: "octocat",
      scope: null,
      accessToken: null,
      accessTokenExpiresAt: null,
      refreshToken: null,
      refreshTokenExpiresAt: null,
      passwordHash: null,
      passwordSalt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    }
  })
}

async function signedInWithGitHub(server: TestServer, email?: string) {
  const signedIn = await signInWithCode(server, email)
  await linkGitHub(server, signedIn.user.id)

  return signedIn
}

async function startCheck(
  server: TestServer,
  token: string,
  start = "start_account_deletion",
  provider = "github"
) {
  const started = await server.auth.handler(action(start, {}, { token }))
  expect(started.status).toBe(200)
  const response = await server.auth.handler(
    action(
      "start_identity_verification_provider_signin",
      { provider, redirect: "/account?verified", errorRedirect: "/account" },
      { token }
    )
  )

  return {
    response,
    stateCookie: readSetCookies(response).get(STATE_COOKIE)?.value ?? ""
  }
}

function finish(
  server: TestServer,
  refreshToken: string,
  stateCookie: string,
  githubId = 4242
) {
  stubGitHub({
    id: githubId,
    emails: [{ email: "octocat@example.com", primary: true, verified: true }]
  })

  return server.auth.handler(
    request(
      "GET",
      `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
      {
        cookies: {
          ...refreshCookieFor(refreshToken),
          [STATE_COOKIE]: stateCookie
        }
      }
    )
  )
}

describe("starting an identity check with a provider", () => {
  it("returns the authorize URL and binds the state to the check", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signedInWithGitHub(server)

    const { response, stateCookie } = await startCheck(server, token)

    expect(response.status).toBe(200)
    const { url } = await valuesOf<{ url: string }>(response)
    expect(new URL(url).origin).toBe("https://github.com")
    expect(decodeState(stateCookie)).toMatchObject({
      intent: "verifyIdentity",
      verificationId: checks(server)[0]?.id,
      redirect: "/account?verified"
    })
  })

  it("refuses a provider the user has no identity at", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signedInWithGitHub(server)

    const { response } = await startCheck(
      server,
      token,
      "start_account_deletion",
      "google"
    )

    expect(response.status).toBe(404)
    expect(await errorCodeOf(response)).toBe("provider_not_linked")
    expect(readSetCookies(response).get(STATE_COOKIE)).toBeUndefined()
  })

  it("refuses without a started action", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signedInWithGitHub(server)

    const response = await server.auth.handler(
      action(
        "start_identity_verification_provider_signin",
        { provider: "github" },
        { token }
      )
    )

    expect(response.status).toBe(401)
    expect(await errorCodeOf(response)).toBe(
      "invalid_identity_verification_session_token"
    )
  })

  it("refuses bearer transport, which drops the state cookie", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signedInWithGitHub(server)

    const response = await server.auth.handler(
      action(
        "start_identity_verification_provider_signin",
        { provider: "github" },
        { token, headers: { "x-auth-transport": "bearer" } }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })
})

describe("finishing an identity check with a provider", () => {
  it("verifies only that action and signs no one in", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    const sessions = server.db.sessions().length

    const response = await finish(server, refreshToken, stateCookie)

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/account?verified")
    expect(readRefreshCookie(response)).toBeUndefined()
    expect(readSetCookies(response).get(STATE_COOKIE)?.value).toBe("")
    expect(server.db.sessions()).toHaveLength(sessions)
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: true
    })
    expect(checks(server)).toEqual([])
    const identities = await selectRows(server.db, "identities", {})
    expect(identities).toHaveLength(1)
    expect(identities[0]?.accessToken).toEqual(expect.any(String))
    expect(
      events(server, "identityVerificationProviderVerificationCompleted")[0]
        ?.data
    ).toMatchObject({ provider: "github" })

    const deleted = await server.auth.handler(
      action("confirm_account_deletion", {}, { token })
    )
    expect(deleted.status).toBe(200)
  })

  it("stores no tokens when it loses the claim", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    loseClaim(server.db)

    const response = await finish(server, refreshToken, stateCookie)

    expect(errorOf(response)).toBe("conflict")
    expect(server.db.rows("identities")[0]?.accessToken).toBeNull()
  })

  it("keeps tokens refreshed while the callback ran", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    let refreshed = false
    beforeWrite(server.db, async (write) => {
      if (refreshed || !("update" in write)) return
      if (write.update.table !== "identities") return
      refreshed = true
      await server.db.update({
        table: "identities",
        where: {},
        values: {
          accessToken: "refreshed-meanwhile",
          updatedAt: new Date(Date.now() + 60_000)
        }
      })
    })

    const response = await finish(server, refreshToken, stateCookie)

    expect(response.headers.get("location")).toBe("/account?verified")
    expect(refreshed).toBe(true)
    expect(server.db.rows("identities")[0]?.accessToken).toBe(
      "refreshed-meanwhile"
    )
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: true
    })
  })

  it("still passes the check when storing the tokens fails", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    beforeWrite(server.db, async (write) => {
      if ("update" in write && write.update.table === "identities") {
        throw new Error("database unavailable")
      }
    })

    const response = await finish(server, refreshToken, stateCookie)

    expect(response.headers.get("location")).toBe("/account?verified")
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: true
    })
    expect(server.db.rows("identities")[0]?.accessToken).toBeNull()
    expect(
      server.logCalls.find(
        (call) =>
          call.message === "provider tokens not stored after identity check"
      )
    ).toMatchObject({ level: "warn", data: { errorName: "Error" } })
  })

  it("verifies nothing when the provider signs in another account", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)

    const response = await finish(server, refreshToken, stateCookie, 6666)

    expect(response.status).toBe(302)
    expect(errorOf(response)).toBe("provider_account_mismatch")
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: false
    })
    expect(checks(server)).toHaveLength(1)
    expect(await selectRows(server.db, "identities", {})).toHaveLength(1)
    expect(
      events(server, "identityVerificationProviderVerificationFailed")
    ).toHaveLength(1)
    const deleted = await server.auth.handler(
      action("confirm_account_deletion", {}, { token })
    )
    expect(await errorCodeOf(deleted)).toBe("identity_not_verified")
  })

  it("verifies nothing for another user's linked account", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const other = await signInWithCode(server, "grace@example.com")
    await linkGitHub(server, other.user.id, "6666")
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)

    const response = await finish(server, refreshToken, stateCookie, 6666)

    expect(errorOf(response)).toBe("provider_account_mismatch")
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: false
    })
  })

  it("passes only the check its state was started for, once", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token, refreshToken } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    await server.auth.handler(action("start_session_revocation", {}, { token }))

    await finish(server, refreshToken, stateCookie)
    const replayed = await finish(server, refreshToken, stateCookie)

    expect(errorOf(replayed)).toBe(
      "invalid_identity_verification_session_token"
    )
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: true
    })
    expect(flowRow(server, "session_revocation")).toMatchObject({
      identityVerified: false
    })
  })

  it("refuses a check started from another session of the same user", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signedInWithGitHub(server)
    const { stateCookie } = await startCheck(server, token)
    const other = await signInAgain(server, "ada@example.com")

    const response = await finish(server, other.refreshToken, stateCookie)

    expect(errorOf(response)).toBe("session_mismatch")
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: false
    })
  })
})

describe("a stolen session", () => {
  it("cannot pass the check without the linked provider account", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const victim = await signedInWithGitHub(server)

    const { stateCookie } = await startCheck(server, victim.token)
    const response = await finish(
      server,
      victim.refreshToken,
      stateCookie,
      9999
    )

    expect(errorOf(response)).toBe("provider_account_mismatch")
    const deleted = await server.auth.handler(
      action("confirm_account_deletion", {}, { token: victim.token })
    )
    expect(await errorCodeOf(deleted)).toBe("identity_not_verified")
    expect(await selectRows(server.db, "identities", {})).toHaveLength(1)
  })

  it("cannot finish the check from another user's session", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const victim = await signedInWithGitHub(server)
    const attacker = await signInWithCode(server, "mallory@example.com")
    const { stateCookie } = await startCheck(server, victim.token)

    const response = await finish(server, attacker.refreshToken, stateCookie)

    expect(errorOf(response)).toBe("invalid_auth_session_token")
    expect(flowRow(server, "account_deletion")).toMatchObject({
      identityVerified: false
    })
  })
})
