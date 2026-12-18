import { describe, expect, it, vi } from "vitest"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const OTHER_PASSWORD = "battery staple correct"
const BEARER = { "x-auth-transport": "bearer" }

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  headers: Record<string, string> = BEARER
) => server.auth.handler(request("POST", `/api/auth${path}`, { body, headers }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { code?: string }).code
  ] as const

const signIn = (server: TestServer, password: string) =>
  post(server, "/sign-in/password", { emailAddress: EMAIL, password })

const storedHash = (server: TestServer) =>
  required(
    server.db.rows("identities").find((row) => row.provider === "password"),
    "password row"
  ).passwordHash

describe.each([true, false])(
  "a reset whose sign-in fails after the password is set (transaction: %s)",
  (transaction) => {
    it("finishes on a retry with the same password", async () => {
      const { privateKeyPem } = await generateTestKeys("ES256")
      let failing = false
      const server = await createTestServer({
        database: createMemoryDatabase({ transaction }),
        password: { verifyPasswordStrength: () => true },
        rateLimit: { passwords: { capacity: 100, refill: "1m" } },
        jwt: {
          privateKey: privateKeyPem,
          claims: async () => {
            if (failing) {
              failing = false
              throw new Error("claims unavailable")
            }
            return {}
          }
        }
      })
      await post(server, "/sign-in/send-code", { emailAddress: EMAIL }, {})
      await post(server, "/sign-in/code", { code: lastCode(server) }, {})
      expect(
        (
          await post(
            server,
            "/sign-in/set-password",
            { password: PASSWORD },
            {}
          )
        ).status
      ).toBe(200)
      expect((await signIn(server, PASSWORD)).status).toBe(200)
      expect(server.db.sessions()).toHaveLength(2)
      const started = await post(server, "/reset-password/start", {
        emailAddress: EMAIL
      })
      const { passwordResetSessionToken } = (await started.json()) as {
        passwordResetSessionToken: string
      }
      expect(
        (
          await post(server, "/reset-password/verify", {
            code: lastCode(server),
            passwordResetSessionToken
          })
        ).status
      ).toBe(204)
      const set = (newPassword: string) =>
        post(server, "/reset-password/set-new-password", {
          newPassword,
          passwordResetSessionToken
        })
      const replaced = storedHash(server)

      failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)

      const written = storedHash(server)
      expect(written).not.toBe(replaced)
      expect(server.db.sessions()).toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))

      expect(await errorOf(await set(OTHER_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect(storedHash(server)).toBe(written)

      const retried = await set(NEW_PASSWORD)
      expect(retried.status).toBe(200)
      expect(await retried.json()).toMatchObject({
        token: expect.any(String),
        sessionToken: expect.any(String)
      })
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(server.db.rows("verifications")).toEqual([])
      expect(storedHash(server)).toBe(written)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toHaveLength(1)

      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
      expect(await errorOf(await signIn(server, PASSWORD))).toEqual([
        401,
        "incorrectPassword"
      ])
    })
  }
)
