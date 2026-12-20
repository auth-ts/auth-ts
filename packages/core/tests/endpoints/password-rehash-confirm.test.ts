import { afterEach, expect, it, vi } from "vitest"
import { hashUserPassword } from "../../src/password/password"
import { createTestInternals } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { action } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const post = (server: TestServer, name: string, values: object = {}) =>
  server.auth.handler(action(name, values))

it("signs in when another sign-in rehashed the password meanwhile, without a second attempt", async () => {
  const server = await createTestServer({
    password: { verifyPasswordStrength: () => true },
    rateLimit: { passwords: { capacity: 1, refill: "1h" } }
  })
  await post(server, "start_email_code_signin", { email: EMAIL })
  await post(server, "verify_email_code_signin_email_code", {
    code: required(server.sentCodes.at(-1), "sent code").code
  })
  await post(server, "set_signup_password", { password: PASSWORD })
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

  const response = await post(server, "sign_in", {
    email: EMAIL,
    password: PASSWORD
  })

  expect(response.status).toBe(200)
})
