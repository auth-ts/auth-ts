import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const updates = [
  {
    kind: "emailAddress",
    route: "update-email",
    set: "set-new-email-address",
    field: "newEmailAddress",
    previous: "ada@example.com",
    next: "ada@lovelace.example"
  },
  {
    kind: "phoneNumber",
    route: "update-phone",
    set: "set-new-phone-number",
    field: "newPhoneNumber",
    previous: "+15550100100",
    next: "+15550100111"
  }
] as const

const named = (name: string) =>
  Object.assign(new Error("database down"), { name })

describe.each(
  updates.flatMap((spec) =>
    [true, false].map((transaction) => ({ ...spec, transaction }))
  )
)("a $kind update (transaction: $transaction)", (spec) => {
  async function readyToVerify() {
    const texts: string[] = []
    const told: string[] = []
    const database = createMemoryDatabase({ transaction: spec.transaction })
    let losing = false
    const movesUser = ({ table, values }: { table: string; values: object }) =>
      table === "users" && spec.kind in values
    const lose = async <T>(moves: boolean, write: () => Promise<T>) => {
      if (!losing || !moves) return write()
      losing = false
      await write()
      throw new Error("connection reset")
    }
    const { transaction } = database
    if (transaction) {
      database.transaction = (writes) =>
        lose(
          writes.some((write) => "update" in write && movesUser(write.update)),
          () => transaction.call(database, writes)
        )
    }
    const update = database.update.bind(database)
    database.update = (query) => lose(movesUser(query), () => update(query))

    const server = await createTestServer({
      database,
      sms: {
        sendCode: ({ code }) => void texts.push(code),
        sendPhoneNumberChangedNotification: ({ phoneNumber }) =>
          void told.push(phoneNumber)
      }
    })
    const { user, token } = await signInWithCode(server)
    if (spec.kind === "phoneNumber") {
      await server.db.update({
        table: "users",
        where: { id: { eq: user.id } },
        values: { phoneNumber: spec.previous }
      })
    }
    const call = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/${spec.route}/${path}`, { token, body })
      )
    await startVerifiedAction(server, token, `/user/${spec.route}/start`)
    expect((await call(spec.set, { [spec.field]: spec.next })).status).toBe(204)
    const code =
      spec.kind === "phoneNumber"
        ? required(texts.at(-1), "text")
        : required(server.sentCodes.at(-1), "code").code

    return {
      server,
      verify: () => call("verify", { code }),
      loseReply: () => {
        losing = true
      },
      told: () =>
        spec.kind === "phoneNumber"
          ? told
          : server.sentEmailChanges.map(({ emailAddress }) => emailAddress)
    }
  }

  it("finishes when the write commits but its reply is lost", async () => {
    const { server, verify, loseReply, told } = await readyToVerify()
    loseReply()

    const response = await verify()

    expect(response.status).toBe(200)
    expect(((await response.json()) as AuthUser)[spec.kind]).toBe(spec.next)
    expect(server.db.users()[0]?.[spec.kind]).toBe(spec.next)
    expect(server.db.rows("verifications")).toEqual([])
    await vi.waitFor(() => expect(told()).toEqual([spec.previous]))

    const again = await verify()
    expect(again.status).toBe(401)
    expect(((await again.json()) as { code: string }).code).toBe("invalidCode")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(told()).toEqual([spec.previous])
  })

  it("answers the write error when reading back also fails", async () => {
    const { server, verify } = await readyToVerify()
    const select = server.db.select.bind(server.db)
    beforeWrite(server.db, (write) => {
      if (
        "update" in write &&
        write.update.table === "users" &&
        spec.kind in write.update.values
      ) {
        vi.spyOn(server.db, "select").mockImplementation(async (query) => {
          if (query.table === "users") throw named("ReadError")
          return select(query)
        })
        throw named("UserWriteError")
      }
    })

    const response = await verify()

    expect(response.status).toBe(500)
    expect(
      server.logCalls.filter((call) => call.level === "error")
    ).toMatchObject([
      {
        message: expect.stringMatching(/ restore failed$/),
        data: { errorName: "ReadError" }
      },
      { message: "requestError", data: { errorName: "UserWriteError" } }
    ])
    vi.mocked(server.db.select).mockRestore()
    expect(server.db.users()[0]?.[spec.kind]).toBe(spec.previous)
  })
})
