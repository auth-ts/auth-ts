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

const insertsUser = (write: AuthWrite) =>
  "insert" in write && write.insert.table === "users"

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

async function signUpLosing(
  options: { transaction: boolean; generateId: boolean; guest?: boolean },
  losing: (write: AuthWrite) => boolean,
  prepare: (database: MemoryDatabase) => void = () => {},
  reply: "reset" | "empty" = "reset"
) {
  const lost: AuthWrite[] = []
  const signedUp = await signUp(options, (database) => {
    prepare(database)
    const { transaction } = database
    const insert = database.insert.bind(database)
    vi.spyOn(database, "insert").mockImplementation(async (input) => {
      const row = await insert(input)
      if (lost.length === 0 && losing({ insert: input } as AuthWrite)) {
        lost.push({ insert: input } as AuthWrite)
        if (reply === "empty") return undefined as never
        throw new Error("connection reset")
      }
      return row
    })
    if (transaction) {
      database.transaction = async (writes) => {
        const results = await transaction.call(database, writes)
        if (lost.length === 0 && writes.some(losing)) {
          lost.push(...writes)
          if (reply === "empty") {
            return results.map((result, index) =>
              losing(required(writes[index], "write")) ? undefined : result
            ) as never
          }
          throw new Error("connection reset")
        }
        return results
      }
    }
  })

  return { ...signedUp, lost }
}

const signInWithPassword = (server: TestServer) =>
  post(server, "/sign-in/password", {
    emailAddress: EMAIL,
    password: PASSWORD
  })

const OPTIONS = [
  { transaction: true, generateId: true },
  { transaction: true, generateId: false },
  { transaction: false, generateId: true },
  { transaction: false, generateId: false }
]

describe.each(OPTIONS)(
  "a sign-up whose password insert fails (%o)",
  (options) => {
    it("leaves no account without a password", async () => {
      const { server, response, failed } = await signUpFailing(
        options,
        insertsPassword
      )

      expect(response.status).toBe(500)
      expect(failed).toHaveLength(1)
      expect(server.db.users()).toEqual([])
      expect(server.db.rows("identities")).toEqual([])
      expect(server.db.sessions()).toEqual([])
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

it("logs an undo that fails", async () => {
  const { server, response } = await signUpFailing(
    { transaction: false, generateId: false },
    (write) =>
      insertsPassword(write) ||
      ("delete" in write && write.delete.table === "users")
  )

  expect(response.status).toBe(409)
  expect(server.logCalls).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: "password sign-up restore failed",
      data: expect.objectContaining({ errorName: "Error" })
    })
  )
})

describe.each(OPTIONS)(
  "a sign-up whose password insert loses its reply (%o)",
  (options) => {
    it("signs up with the password", async () => {
      const { server, response, lost } = await signUpLosing(
        options,
        insertsPassword
      )

      expect(lost).not.toEqual([])
      expect(response.status).toBe(200)
      const [user] = server.db.users()
      expect(server.db.users()).toEqual([
        expect.objectContaining({ type: "user", emailAddress: EMAIL })
      ])
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ provider: "password", userId: user?.id })
      ])
      expect((await signInWithPassword(server)).status).toBe(200)
    })

    it("upgrades a guest with the password", async () => {
      const { server, response, guest, lost } = await signUpLosing(
        { ...options, guest: true },
        insertsPassword
      )

      expect(lost).not.toEqual([])
      expect(response.status).toBe(200)
      expect(server.db.users()).toEqual([
        expect.objectContaining({
          id: guest?.id,
          type: "user",
          emailAddress: EMAIL
        })
      ])
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ provider: "password", userId: guest?.id })
      ])
      expect((await signInWithPassword(server)).status).toBe(200)
    })
  }
)

describe.each(OPTIONS.filter((options) => options.generateId))(
  "a sign-up whose user insert loses its reply (%o)",
  (options) => {
    it("signs up with the password", async () => {
      const { server, response, lost } = await signUpLosing(
        options,
        insertsUser
      )

      expect(lost).not.toEqual([])
      expect(response.status).toBe(200)
      const [user] = server.db.users()
      expect(server.db.users()).toEqual([
        expect.objectContaining({ type: "user", emailAddress: EMAIL })
      ])
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ provider: "password", userId: user?.id })
      ])
      expect((await signInWithPassword(server)).status).toBe(200)
    })

    it("signs up with the password when the insert returns no row", async () => {
      const { server, response, lost } = await signUpLosing(
        options,
        insertsUser,
        undefined,
        "empty"
      )

      expect(lost).not.toEqual([])
      expect(response.status).toBe(200)
      const [user] = server.db.users()
      expect(server.db.users()).toEqual([
        expect.objectContaining({ type: "user", emailAddress: EMAIL })
      ])
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ provider: "password", userId: user?.id })
      ])
      expect((await signInWithPassword(server)).status).toBe(200)
    })
  }
)

describe.each(OPTIONS.filter((options) => !options.generateId))(
  "a sign-up whose user insert loses its reply without generateId (%o)",
  (options) => {
    it("leaves an account without a password to reset", async () => {
      const { server, response, lost } = await signUpLosing(
        options,
        insertsUser
      )

      expect(lost).not.toEqual([])
      expect(response.status).toBe(409)
      expect(server.db.users()).toEqual([
        expect.objectContaining({ type: "user", emailAddress: EMAIL })
      ])
      expect(server.db.rows("identities")).toEqual([])
      expect((await signInWithPassword(server)).status).toBe(401)
      await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
      const signedIn = await post(server, "/sign-in/code", {
        code: lastCode(server)
      })
      expect(signedIn.status).toBe(200)
      expect(readRefreshCookie(signedIn)).toBeDefined()
      const started = await post(server, "/reset-password/start", {
        emailAddress: EMAIL
      })
      const { passwordResetSessionToken } = (await started.json()) as {
        passwordResetSessionToken: string
      }
      await post(server, "/reset-password/verify", {
        code: lastCode(server),
        passwordResetSessionToken
      })
      const reset = await post(server, "/reset-password/set-new-password", {
        newPassword: PASSWORD,
        passwordResetSessionToken
      })
      expect(reset.status).toBe(200)
      expect((await signInWithPassword(server)).status).toBe(200)
    })
  }
)

const failFirstPasswordRead = (database: MemoryDatabase) => {
  const select = database.select.bind(database)
  let failing = true
  vi.spyOn(database, "select").mockImplementation(async (input) => {
    if (failing && input.table === "identities" && "provider" in input.where) {
      failing = false
      throw new Error("database unavailable")
    }
    return select(input)
  })
}

it("keeps a user whose lost password reply it cannot check", async () => {
  const { server, response, lost } = await signUpLosing(
    { transaction: false, generateId: true },
    insertsPassword,
    failFirstPasswordRead
  )

  expect(lost).not.toEqual([])
  expect(response.status).toBe(409)
  expect(server.logCalls).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: "password sign-up restore failed",
      data: expect.objectContaining({ errorName: "Error" })
    })
  )
  expect(server.db.users()).toHaveLength(1)
  expect(server.db.rows("identities")).toHaveLength(1)
  expect((await signInWithPassword(server)).status).toBe(200)
})

const NEW_PASSWORD = "another horse battery"

describe.each(OPTIONS)(
  "a guest sign-up whose password reply and read-back are lost (%o)",
  (options) => {
    const interrupted = async () => {
      const signedUp = await signUpLosing(
        { ...options, guest: true },
        insertsPassword,
        failFirstPasswordRead
      )
      expect(signedUp.response.status).toBe(500)
      expect(signedUp.server.db.rows("identities")).toHaveLength(1)
      return signedUp
    }
    const writeFirst = (
      server: TestServer,
      values: (update: Record<string, unknown>) => Record<string, unknown>
    ) => {
      const stop = beforeWrite(server.db, async (write) => {
        if (!("update" in write) || write.update.table !== "identities") return
        stop()
        const [row] = server.db.rows("identities")
        await server.db.update({
          table: "identities",
          where: { id: { eq: required(row, "password row").id } },
          values: values(write.update.values)
        })
      })
    }

    const loseReply = (server: TestServer, table: "users" | "identities") => {
      const stop = beforeWrite(server.db, async (write) => {
        if (!("update" in write) || write.update.table !== table) return
        stop()
        await server.db.update(write.update)
        throw new Error("connection reset")
      })
    }

    it("lets the guest's next sign-up set the password", async () => {
      const { server, guest, cookies } = await interrupted()

      const response = await setPassword(server, cookies, NEW_PASSWORD)

      expect(response.status).toBe(200)
      expect(server.db.users()).toEqual([
        expect.objectContaining({
          id: guest?.id,
          type: "user",
          emailAddress: EMAIL
        })
      ])
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ provider: "password", userId: guest?.id })
      ])
      expect((await signInWithPassword(server)).status).toBe(401)
      const signedIn = await post(server, "/sign-in/password", {
        emailAddress: EMAIL,
        password: NEW_PASSWORD
      })
      expect(signedIn.status).toBe(200)
    })

    it.each(["users", "identities"] as const)(
      "sets the password when the %s update loses its reply",
      async (table) => {
        const { server, guest, cookies } = await interrupted()
        loseReply(server, table)

        const response = await setPassword(server, cookies, NEW_PASSWORD)

        expect(response.status).toBe(200)
        expect(server.db.users()).toEqual([
          expect.objectContaining({ id: guest?.id, type: "user" })
        ])
        expect(server.db.rows("identities")).toHaveLength(1)
        const signedIn = await post(server, "/sign-in/password", {
          emailAddress: EMAIL,
          password: NEW_PASSWORD
        })
        expect(signedIn.status).toBe(200)
      }
    )

    it("keeps a password another request sets meanwhile", async () => {
      const { server, cookies } = await interrupted()
      writeFirst(server, () => ({ passwordHash: "other" }))

      const response = await setPassword(server, cookies, NEW_PASSWORD)

      expect(response.status).toBe(409)
      expect(server.db.rows("identities")).toEqual([
        expect.objectContaining({ passwordHash: "other" })
      ])
    })

    it("accepts its own password written meanwhile", async () => {
      const { server, guest, cookies } = await interrupted()
      writeFirst(server, ({ passwordHash, passwordSalt }) => ({
        passwordHash,
        passwordSalt
      }))

      const response = await setPassword(server, cookies, NEW_PASSWORD)

      expect(response.status).toBe(200)
      expect(server.db.users()).toEqual([
        expect.objectContaining({ id: guest?.id, type: "user" })
      ])
      const signedIn = await post(server, "/sign-in/password", {
        emailAddress: EMAIL,
        password: NEW_PASSWORD
      })
      expect(signedIn.status).toBe(200)
    })
  }
)

describe.each(OPTIONS)("overlapping guest sign-ups (%o)", (options) => {
  const overlap = async (
    paused: (write: AuthWrite) => boolean,
    first: string,
    second: string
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
    const stop = beforeWrite(database, async (write) => {
      if (!paused(write)) return
      stop()
      other = post(
        server,
        "/sign-in/set-password",
        { password: second },
        { cookies: late }
      )
      await other
    })
    const responses = [
      await post(
        server,
        "/sign-in/set-password",
        { password: first },
        { cookies: early }
      ),
      await required(other, "second sign-up")
    ]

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

  it("keeps the password of the sign-up that converted the guest first", async () => {
    const { server, guest, responses } = await overlap(
      (write) => "update" in write && write.update.table === "users",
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
})
