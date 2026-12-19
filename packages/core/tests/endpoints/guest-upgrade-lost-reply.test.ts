import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function guestLosingUpgradeReply(passwords: boolean) {
  const database = createMemoryDatabase()
  const update = database.update.bind(database)
  const lost: string[] = []
  database.update = async (query) => {
    const result = await update(query)
    if (query.table === "users" && "type" in query.values) {
      lost.push(String(query.where.id?.eq))
      throw new Error("connection reset")
    }
    return result
  }
  const server = await createTestServer({
    database,
    guest: true,
    ...(passwords ? { password: { verifyPasswordStrength: () => true } } : {})
  })
  const response = await post(server, "/sign-in/guest")
  const guest = ((await response.json()) as { user: AuthUser }).user
  const cookies = refreshCookieFor(
    required(readRefreshCookie(response), "guest cookie").value,
    guest.id
  )
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL })

  return { server, guest, cookies, lost }
}

describe("a guest upgrade whose reply is lost", () => {
  it("signs the guest in by code", async () => {
    const { server, guest, cookies, lost } =
      await guestLosingUpgradeReply(false)

    const response = await post(
      server,
      "/sign-in/code",
      { code: lastCode(server) },
      { cookies }
    )

    expect(lost).toEqual([guest.id])
    expect(response.status).toBe(200)
    expect(readRefreshCookie(response)).toBeDefined()
    expect(server.db.users()).toMatchObject([
      { id: guest.id, type: "user", emailAddress: EMAIL }
    ])
  })

  it("signs the guest in with its new password", async () => {
    const { server, guest, cookies, lost } = await guestLosingUpgradeReply(true)
    await post(server, "/sign-in/code", { code: lastCode(server) }, { cookies })
    expect(lost).toEqual([])

    const response = await post(
      server,
      "/sign-in/set-password",
      { password: PASSWORD },
      { cookies }
    )

    expect(lost).toEqual([guest.id])
    expect(response.status).toBe(200)
    expect(readRefreshCookie(response)).toBeDefined()
    expect(server.db.users()).toMatchObject([
      { id: guest.id, type: "user", emailAddress: EMAIL }
    ])
    expect(
      (
        await post(server, "/sign-in/password", {
          emailAddress: EMAIL,
          password: PASSWORD
        })
      ).status
    ).toBe(200)
  })
})
