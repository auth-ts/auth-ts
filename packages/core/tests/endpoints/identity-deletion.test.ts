import { afterEach, describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { loseClaim } from "../helpers/rows"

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
