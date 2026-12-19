import { afterEach, expect, it, vi } from "vitest"
import { hashUserPassword } from "../../src/password/password"
import { createTestInternals } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const post = (server: TestServer, path: string, body: unknown = {}) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { body }))

it("signs in when another sign-in rehashed the password meanwhile, without a second attempt", async () => {
  const server = await createTestServer({
    password: { verifyPasswordStrength: () => true },
    rateLimit: { passwords: { capacity: 1, refill: "1h" } }
  })
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
  await post(server, "/sign-in/code", {
    code: required(server.sentCodes.at(-1), "sent code").code
  })
  await post(server, "/sign-in/set-password", { password: PASSWORD })
  const { internals } = await createTestInternals({ database: server.db })
  const rehashed = await hashUserPassword(internals, PASSWORD)
  const userId = required(server.db.users()[0], "user").id
  const insert = server.db.insert.bind(server.db)
  vi.spyOn(server.db, "insert").mockImplementation(async (query) => {
    if (query.table === "sessions")
      await server.db.update({
        table: "identities",
        where: { userId: { eq: userId }, provider: { eq: "password" } },
        values: rehashed
      })
    return insert(query)
  })

  const response = await post(server, "/sign-in/password", {
    emailAddress: EMAIL,
    password: PASSWORD
  })

  expect(response.status).toBe(200)
})
