import { expect, it } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

it("logs a failed cleanup and reports the error that ended the sign-in", async () => {
  const server = await createTestServer({
    jwt: {
      privateKey: (await generateTestKeys("ES256")).privateKeyPem,
      claims: async () => {
        throw new Error("claims unavailable")
      }
    }
  })
  beforeWrite(server.db, (write) => {
    if ("delete" in write && write.delete.table === "sessions")
      throw new Error("database unavailable")
  })

  await server.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress: "ada@example.com" }
    })
  )
  const failed = await server.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(server.sentCodes.at(-1), "code").code }
    })
  )

  expect(failed.status).toBe(500)
  expect(server.logCalls).toContainEqual({
    level: "error",
    message: "orphaned session cleanup failed",
    data: expect.objectContaining({ errorName: "Error" })
  })
  expect(server.logCalls).toContainEqual({
    level: "debug",
    message: "requestError",
    data: expect.objectContaining({ error: "Error: claims unavailable" })
  })
})

it("reports a long session id when its cleanup also fails", async () => {
  const server = await createTestServer({
    generateId: (table) =>
      table === "sessions" ? "x".repeat(129) : crypto.randomUUID()
  })
  beforeWrite(server.db, (write) => {
    if ("delete" in write && write.delete.table === "sessions")
      throw new Error("database unavailable")
  })

  await server.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress: "ada@example.com" }
    })
  )
  const failed = await server.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(server.sentCodes.at(-1), "code").code }
    })
  )

  expect(failed.status).toBe(500)
  expect(server.logCalls).toContainEqual({
    level: "error",
    message: "orphaned session cleanup failed",
    data: expect.objectContaining({ errorName: "Error" })
  })
  expect(server.logCalls).toContainEqual(
    expect.objectContaining({
      data: expect.objectContaining({
        error: expect.stringContaining("A session id is empty")
      })
    })
  )
})
