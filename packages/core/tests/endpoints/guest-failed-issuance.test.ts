import { describe, expect, it } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { request } from "../helpers/request"

async function failingClaims() {
  return createTestServer({
    guest: true,
    jwt: {
      privateKey: (await generateTestKeys("ES256")).privateKeyPem,
      claims: async () => {
        throw new Error("claims unavailable")
      }
    }
  })
}

describe("a guest sign-in whose session cannot be issued", () => {
  it("leaves no guest user behind", async () => {
    const server = await failingClaims()

    const failed = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(failed.status).toBe(500)
    expect(server.db.users()).toEqual([])
    expect(server.db.sessions()).toEqual([])
  })

  it("logs an undo that fails and still reports the original error", async () => {
    const server = await failingClaims()
    beforeWrite(server.db, (write) => {
      if ("delete" in write && write.delete.table === "users")
        throw new Error("database unavailable")
    })

    const failed = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(failed.status).toBe(500)
    expect(server.logCalls).toContainEqual({
      level: "error",
      message: "guest sign-in restore failed",
      data: expect.objectContaining({ errorName: "Error" })
    })
    expect(server.logCalls).toContainEqual({
      level: "debug",
      message: "requestError",
      data: expect.objectContaining({ error: "Error: claims unavailable" })
    })
  })
})
