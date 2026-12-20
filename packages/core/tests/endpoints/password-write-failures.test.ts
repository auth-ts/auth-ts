import { afterEach, describe, expect, it, vi } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import { action, errorCodeOf, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const NEW_PASSWORD = "staple battery horse"
const BEARER = { "x-auth-transport": "bearer" }

const post = (
  server: TestServer,
  name: string,
  values: object = {},
  options: Parameters<typeof action>[2] = {}
) => server.auth.handler(action(name, values, options))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function verifiedReset(server: TestServer) {
  const started = await post(
    server,
    "start_password_reset",
    { email: EMAIL },
    { headers: BEARER }
  )
  const { passwordResetSessionToken } = await valuesOf<{
    passwordResetSessionToken: string
  }>(started)
  await post(
    server,
    "verify_password_reset_email_code",
    { code: lastCode(server), passwordResetSessionToken },
    { headers: BEARER }
  )

  return () =>
    post(
      server,
      "set_password_reset_new_password",
      { newPassword: NEW_PASSWORD, passwordResetSessionToken },
      { headers: BEARER }
    )
}

const signIn = (server: TestServer, password: string) =>
  post(server, "sign_in", { email: EMAIL, password })

async function accountWithoutPassword(database: MemoryDatabase) {
  const byCode = await createTestServer({ database })
  const { token } = await signInWithCode(byCode, EMAIL)
  await signInAgain(byCode, EMAIL)
  const server = await createTestServer({
    database,
    password: { verifyPasswordStrength: () => true }
  })

  return { server, token }
}

const passwordRows = (server: TestServer) =>
  server.db
    .rows("identities")
    .filter((identity) => identity.provider === "password")

describe.each([true, false])(
  "a reset whose cleanup fails after the password is set (transaction: %s)",
  (transaction) => {
    it("signs in, notifies, and leaves no old session or usable flow", async () => {
      const { server, token } = await accountWithoutPassword(
        createMemoryDatabase({ transaction })
      )
      const options = { token, headers: BEARER }
      const started = await post(server, "start_password_update", {}, options)
      const { passwordUpdateSessionToken, identityVerificationSessionToken } =
        await valuesOf<Record<string, string>>(started)
      await post(
        server,
        "issue_identity_verification_email_code",
        { identityVerificationSessionToken },
        options
      )
      expect(
        (
          await post(
            server,
            "verify_identity_verification_email_code",
            { code: lastCode(server), identityVerificationSessionToken },
            options
          )
        ).status
      ).toBe(200)
      const set = await verifiedReset(server)

      const remove = server.db.delete.bind(server.db)
      const failed: string[] = []
      vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
        const where = query.where as Record<string, unknown>
        const cleanup =
          (query.table === "verifications" && "sessionId" in where) ||
          (query.table === "sessions" && Object.keys(where).join() === "userId")
        if (passwordRows(server).length > 0 && cleanup) {
          failed.push(query.table)
          throw new Error("connection reset")
        }
        return remove(query)
      })

      const response = await set()

      expect(new Set(failed)).toEqual(new Set(["sessions", "verifications"]))
      expect(response.status).toBe(200)
      const body = await valuesOf<{ sessionToken?: string }>(response)
      expect(body.sessionToken).toEqual(expect.any(String))
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(server.sentPasswordUpdates).toHaveLength(1)
      expect(
        server.logCalls.filter(
          (call) => call.message === "password reset cleanup failed"
        )
      ).not.toEqual([])
      vi.restoreAllMocks()

      expect(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: "another horse battery", passwordUpdateSessionToken },
          options
        ).then((denied) => denied.status)
      ).toBe(401)
      expect(await errorCodeOf(await set())).toBe(
        "invalid_password_reset_session_token"
      )
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    })
  }
)

describe.each([true, false])(
  "a first password whose insert returns no row (transaction: %s)",
  (transaction) => {
    it("does not report success", async () => {
      const database = createMemoryDatabase({ transaction })
      let dropping = false
      const drops = (write: object) =>
        dropping &&
        "insert" in write &&
        (write.insert as { table: string }).table === "identities"
      const insert = database.insert.bind(database)
      database.insert = async (query) =>
        drops({ insert: query }) ? undefined : insert(query)
      const commit = database.transaction?.bind(database)
      if (commit) {
        database.transaction = async (writes) => {
          const results = await commit(writes.filter((write) => !drops(write)))
          return writes.map((write) =>
            drops(write) ? undefined : results.shift()
          )
        }
      }
      const { server } = await accountWithoutPassword(database)
      const set = await verifiedReset(server)
      dropping = true

      const response = await set()

      expect(response.status).toBe(500)
      expect(passwordRows(server)).toEqual([])
      dropping = false
      expect(await errorCodeOf(await signIn(server, NEW_PASSWORD))).toBe(
        "incorrect_password"
      )
    })
  }
)
