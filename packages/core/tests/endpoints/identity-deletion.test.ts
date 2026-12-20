import { afterEach, describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { loseClaim } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const GITHUB_ONLY = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  },
  email: undefined
}

afterEach(() => {
  vi.restoreAllMocks()
})

const codeOf = async (response: Response) =>
  ((await response.json()) as { code: string }).code

const deletionRows = (server: TestServer) =>
  server.db
    .rows("verifications")
    .filter((row) => row.verifyingAction === "identity_deletion")

async function link(server: TestServer, userId: string, provider = "github") {
  const identity = await server.db.insert({
    table: "identities",
    values: {
      userId,
      provider,
      providerUserId: `${provider}-${userId}`,
      label: null,
      scope: null,
      accessToken: null,
      accessTokenExpiresAt: null,
      refreshToken: null,
      refreshTokenExpiresAt: null,
      passwordHash: provider === "password" ? "scrypt$x$00" : null,
      passwordSalt: provider === "password" ? "00" : null,
      createdAt: new Date(),
      updatedAt: new Date()
    }
  })

  return required(identity, "identity").id
}

function remove(server: TestServer, token: string, id: string) {
  return server.auth.handler(
    request("DELETE", `/api/auth/identities/${id}`, { token })
  )
}

const identityIds = (server: TestServer) =>
  server.db.rows("identities").map((identity) => identity.id)

describe("disconnecting a provider", () => {
  it("deletes the identity once verified, and spends the deletion", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const github = await link(server, user.id)
    const google = await link(server, user.id, "google")
    await startVerifiedAction(server, token, "/identities/delete/start")

    const deleted = await remove(server, token, github)
    expect(deleted.status).toBe(204)
    expect(identityIds(server)).toEqual([google])
    expect(deletionRows(server)).toEqual([])
    expect(
      server.logCalls.find(
        (call) => call.message === "identityDeletionCompleted"
      )?.data
    ).toMatchObject({ identityId: github, provider: "github" })

    const again = await remove(server, token, google)
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalidCode")
    expect(identityIds(server)).toEqual([google])
  })

  it("refuses a stolen session that has not passed a check", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const github = await link(server, user.id)

    const unstarted = await remove(server, token, github)
    expect(unstarted.status).toBe(401)
    expect(await codeOf(unstarted)).toBe("invalidCode")

    await server.auth.handler(
      request("POST", "/api/auth/identities/delete/start", { token })
    )
    const unverified = await remove(server, token, github)
    expect(unverified.status).toBe(403)
    expect(await codeOf(unverified)).toBe("verificationRequired")
    expect(identityIds(server)).toEqual([github])
  })

  it("refuses another user's identity and keeps the deletion", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const other = await signInWithCode(server, "grace@example.com")
    const own = await link(server, user.id)
    const theirs = await link(server, other.user.id)
    await startVerifiedAction(server, token, "/identities/delete/start")

    for (const id of [theirs, "unknown"]) {
      const refused = await remove(server, token, id)
      expect(refused.status, id).toBe(404)
      expect(await codeOf(refused)).toBe("notFound")
    }
    expect(identityIds(server)).toEqual([own, theirs])

    expect((await remove(server, token, own)).status).toBe(204)
    expect(identityIds(server)).toEqual([theirs])
  })

  it("refuses the password identity", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const password = await link(server, user.id, "password")
    await startVerifiedAction(server, token, "/identities/delete/start")

    const refused = await remove(server, token, password)
    expect(refused.status).toBe(404)
    expect(identityIds(server)).toEqual([password])
  })

  it("deletes nothing when the claim is lost", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const github = await link(server, user.id)
    await startVerifiedAction(server, token, "/identities/delete/start")
    loseClaim(server.db)

    const lost = await remove(server, token, github)
    expect(lost.status).toBe(409)
    expect(identityIds(server)).toEqual([github])
  })
})

function gitHubCallback(server: TestServer, stateCookie: string, cookies = {}) {
  stubGitHub({
    id: 4242,
    emails: [{ email: "octocat@example.com", primary: true, verified: true }]
  })

  return server.auth.handler(
    request(
      "GET",
      `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
      { cookies: { ...cookies, [STATE_COOKIE]: stateCookie } }
    )
  )
}

const stateOf = (response: Response) =>
  required(readSetCookies(response).get(STATE_COOKIE), "state").value

async function signUpWithGitHub(server: TestServer) {
  const started = await server.auth.handler(
    request("POST", "/api/auth/sign-in/provider/github", { body: {} })
  )
  const signedIn = await gitHubCallback(server, stateOf(started))
  const refreshToken = required(readRefreshCookie(signedIn), "refresh").value
  const userId = required(server.db.rows("users")[0], "user").id

  return {
    userId,
    refreshToken,
    token: await mintToken(server.auth, refreshToken, userId)
  }
}

async function verifyWithGitHub(
  server: TestServer,
  token: string,
  refreshToken: string
) {
  await server.auth.handler(
    request("POST", "/api/auth/identities/delete/start", { token })
  )
  const started = await server.auth.handler(
    request("POST", "/api/auth/user/verify/provider/github", {
      token,
      body: { redirect: "/account" }
    })
  )
  const verified = await gitHubCallback(
    server,
    stateOf(started),
    refreshCookieFor(refreshToken)
  )
  expect(verified.headers.get("location")).toBe("/account")
}

describe("disconnecting the last way to sign in", () => {
  it("refuses a GitHub-only user with no email channel, keeping the check", async () => {
    const server = await createTestServer(GITHUB_ONLY)
    const { userId, token, refreshToken } = await signUpWithGitHub(server)
    await link(server, userId, "google")
    const [github] = server.db
      .rows("identities")
      .filter((identity) => identity.provider === "github")
    await verifyWithGitHub(server, token, refreshToken)

    const refused = await remove(server, token, required(github, "github").id)
    expect(refused.status).toBe(409)
    expect(await codeOf(refused)).toBe("lastSignInMethod")
    expect(server.db.rows("identities")).toHaveLength(2)

    await server.db.insert({
      table: "passkeys",
      values: {
        userId,
        webauthnCredentialId: "credential",
        webauthnAuthenticatorId: "authenticator",
        cosePublicKey: "public-key",
        name: "Laptop",
        createdAt: new Date(),
        updatedAt: new Date()
      }
    })
    const deleted = await remove(server, token, required(github, "github").id)
    expect(deleted.status).toBe(204)
  })

  it("lets a GitHub-only user go once another provider signs them in", async () => {
    const server = await createTestServer({
      ...GITHUB_ONLY,
      providers: {
        ...GITHUB_ONLY.providers,
        google: { clientId: "client-id", clientSecret: "client-secret" }
      }
    })
    const { userId, token, refreshToken } = await signUpWithGitHub(server)
    const [github] = server.db.rows("identities")
    await link(server, userId, "google")
    await verifyWithGitHub(server, token, refreshToken)

    const deleted = await remove(server, token, required(github, "github").id)
    expect(deleted.status).toBe(204)
  })

  it("counts an address the server can send a code to", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const github = await link(server, user.id)
    await startVerifiedAction(server, token, "/identities/delete/start")

    expect((await remove(server, token, github)).status).toBe(204)
  })
})
