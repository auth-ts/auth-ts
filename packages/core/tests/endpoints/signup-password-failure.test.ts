import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser, AuthWrite } from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "another horse battery"

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const insertsPassword = (write: AuthWrite) =>
  "insert" in write &&
  write.insert.table === "identities" &&
  write.insert.values.provider === "password"

async function signUp(
  options: { transaction: boolean; generateId: boolean; guest?: boolean },
  prepare: (database: MemoryDatabase) => void
) {
  const database = createMemoryDatabase({ transaction: options.transaction })
  prepare(database)
  const server = await createTestServer({
    database,
    guest: true,
    password: { verifyPasswordStrength: () => true },
    ...(options.generateId ? { generateId: () => crypto.randomUUID() } : {})
  })
  let cookies: Record<string, string> = {}
  let guest: AuthUser | undefined
  if (options.guest) {
    const response = await post(server, "/sign-in/guest")
    guest = ((await response.json()) as { user: AuthUser }).user
    cookies = refreshCookieFor(
      required(readRefreshCookie(response), "guest cookie").value,
      guest.id
    )
  }
  const response = await setPassword(server, cookies)

  return { server, response, guest, cookies }
}

async function setPassword(
  server: TestServer,
  cookies: Record<string, string>,
  password = PASSWORD
) {
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
  await post(server, "/sign-in/code", { code: lastCode(server) }, { cookies })

  return post(server, "/sign-in/set-password", { password }, { cookies })
}

async function signUpFailing(
  options: { transaction: boolean; generateId: boolean; guest?: boolean },
  failing: (write: AuthWrite) => boolean
) {
  const failed: AuthWrite[] = []
  const signedUp = await signUp(options, (database) => {
    beforeWrite(database, (write) => {
      if (!failing(write)) return
      failed.push(write)
      throw new Error("database unavailable")
    })
  })

  return { ...signedUp, failed }
}

const OPTIONS = [
  { transaction: true, generateId: true },
  { transaction: true, generateId: false },
  { transaction: false, generateId: true },
  { transaction: false, generateId: false }
]

describe.each(OPTIONS)(
  "a sign-up whose password insert fails (%o)",
  (options) => {
    it("leaves no account, or one that signs in with a code", async () => {
      const { server, response, failed } = await signUpFailing(
        options,
        insertsPassword
      )

      expect(response.status).toBe(500)
      expect(failed).not.toEqual([])
      expect(server.db.rows("identities")).toEqual([])
      expect(server.db.sessions()).toEqual([])
      if (options.transaction && options.generateId) {
        expect(server.db.users()).toEqual([])
        return
      }
      expect(server.db.users()).toEqual([
        expect.objectContaining({ type: "user", emailAddress: EMAIL })
      ])
      await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
      const signedIn = await post(server, "/sign-in/code", {
        code: lastCode(server)
      })
      expect(signedIn.status).toBe(200)
    })

    it("leaves a guest a guest", async () => {
      const { server, response, guest } = await signUpFailing(
        { ...options, guest: true },
        insertsPassword
      )

      expect(response.status).toBe(500)
      expect(server.db.users()).toEqual([
        expect.objectContaining({
          id: guest?.id,
          type: "guest",
          emailAddress: null
        })
      ])
      expect(server.db.rows("identities")).toEqual([])
    })
  }
)

describe.each(OPTIONS)("overlapping guest sign-ups (%o)", (options) => {
  const overlap = async (
    paused: (write: AuthWrite) => boolean,
    first: string,
    second: string,
    held?: (write: AuthWrite) => boolean
  ) => {
    const database = createMemoryDatabase({ transaction: options.transaction })
    beforeWrite(database)
    const server = await createTestServer({
      database,
      guest: true,
      password: { verifyPasswordStrength: () => true },
      ...(options.generateId ? { generateId: () => crypto.randomUUID() } : {})
    })
    const response = await post(server, "/sign-in/guest")
    const guest = ((await response.json()) as { user: AuthUser }).user
    const cookies = refreshCookieFor(
      required(readRefreshCookie(response), "guest cookie").value,
      guest.id
    )
    const started = async () => {
      const sent = await post(server, "/sign-in/send-code", {
        emailAddress: EMAIL
      })
      const [name, { value }] = required(
        [...readSetCookies(sent)].find(([name]) =>
          name.endsWith("auth-ts.sign-in")
        ),
        "sign-in cookie"
      )
      const flow = { ...cookies, [name]: value }
      await post(
        server,
        "/sign-in/code",
        { code: lastCode(server) },
        { cookies: flow }
      )
      return flow
    }
    const [early, late] = [await started(), await started()]
    let other: Promise<Response> | undefined
    let reached = () => {}
    let finished = () => {}
    const done = new Promise<void>((resolve) => {
      finished = resolve
    })
    const stop = beforeWrite(database, async (write) => {
      if (other) {
        if (!held?.(write)) return
        stop()
        reached()
        await done
        return
      }
      if (!paused(write)) return
      if (!held) stop()
      other = post(
        server,
        "/sign-in/set-password",
        { password: second },
        { cookies: late }
      )
      await Promise.race([
        other,
        new Promise<void>((resolve) => {
          reached = resolve
        })
      ])
    })
    const responses = [
      await post(
        server,
        "/sign-in/set-password",
        { password: first },
        { cookies: early }
      )
    ]
    finished()
    responses.push(await required(other, "second sign-up"))

    return { server, guest, responses }
  }
  const signsIn = async (server: TestServer, password: string) =>
    (
      await post(server, "/sign-in/password", {
        emailAddress: EMAIL,
        password
      })
    ).status

  it("keeps the password of the sign-up that finished first", async () => {
    const { server, guest, responses } = await overlap(
      (write) => "delete" in write && write.delete.table === "verifications",
      NEW_PASSWORD,
      PASSWORD
    )

    expect(responses.map(({ status }) => status)).toEqual([409, 200])
    expect(server.db.users()).toEqual([
      expect.objectContaining({
        id: guest.id,
        type: "user",
        emailAddress: EMAIL
      })
    ])
    expect(server.db.rows("identities")).toHaveLength(1)
    expect(await signsIn(server, PASSWORD)).toBe(200)
    expect(await signsIn(server, NEW_PASSWORD)).toBe(401)
  })

  it("keeps the password of the sign-up that saved its password first", async () => {
    const { server, guest, responses } = await overlap(
      (write) => "update" in write && write.update.table === "users",
      PASSWORD,
      NEW_PASSWORD
    )

    expect(responses.map(({ status }) => status)).toEqual([200, 409])
    expect(server.db.users()).toEqual([
      expect.objectContaining({
        id: guest.id,
        type: "user",
        emailAddress: EMAIL
      })
    ])
    expect(server.db.rows("identities")).toHaveLength(1)
    expect(await signsIn(server, PASSWORD)).toBe(200)
    expect(await signsIn(server, NEW_PASSWORD)).toBe(401)
  })

  it("keeps the first password while the other's identity update is held", async () => {
    const { server, guest, responses } = await overlap(
      (write) => "update" in write && write.update.table === "users",
      PASSWORD,
      NEW_PASSWORD,
      (write) => "update" in write && write.update.table === "identities"
    )

    expect(responses.map(({ status }) => status)).toEqual([200, 409])
    expect(server.db.users()).toEqual([
      expect.objectContaining({
        id: guest.id,
        type: "user",
        emailAddress: EMAIL
      })
    ])
    expect(server.db.rows("identities")).toHaveLength(1)
    expect(await signsIn(server, PASSWORD)).toBe(200)
    expect(await signsIn(server, NEW_PASSWORD)).toBe(401)
  })
})
