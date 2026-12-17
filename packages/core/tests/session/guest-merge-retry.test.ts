import { describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { generateTestKeys } from "../helpers/generate-test-keys"
import {
  mintToken,
  readRefreshCookie,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

function moveGuestTodos(db: MemoryDatabase) {
  const todos: { userId: string }[] = []
  const lose = { nextMerge: false }
  const update = db.update.bind(db)
  vi.spyOn(db, "update").mockImplementation(async (query) => {
    const rows = await update(query)
    if (query.table === "users" && "primaryUserId" in query.values) {
      for (const row of rows as AuthUser[]) {
        for (const todo of todos) {
          if (
            row.type === "guest" &&
            row.primaryUserId &&
            todo.userId === row.id
          ) {
            todo.userId = row.primaryUserId
          }
        }
      }
      if (lose.nextMerge) {
        lose.nextMerge = false
        throw new Error("connection lost after commit")
      }
    }
    return rows
  })

  return { todos, lose }
}

async function guestBeside(emailAddress?: string) {
  let fail = false
  const server = await createTestServer({
    guest: true,
    jwt: {
      privateKey: (await generateTestKeys("ES256")).privateKeyPem,
      claims: async () => {
        if (fail) throw new Error("claims unavailable")
        return {}
      }
    }
  })
  const account = emailAddress
    ? (await signInWithCode(server, emailAddress)).user
    : undefined
  const { todos, lose } = moveGuestTodos(server.db)
  const guest = await server.auth.handler(
    request("POST", "/api/auth/sign-in/guest")
  )
  const guestId = ((await guest.json()) as { user: AuthUser }).user.id
  const refreshToken = required(readRefreshCookie(guest), "cookie").value
  const cookies = refreshCookieFor(refreshToken, guestId)
  const signIn = async (address: string) => {
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: address },
        cookies
      })
    )
    return server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(server.sentCodes.at(-1), "code").code },
        cookies
      })
    )
  }

  return {
    server,
    account,
    todos,
    lose,
    guestId,
    refreshToken,
    signIn,
    failNext: (value: boolean) => {
      fail = value
    }
  }
}

describe("a guest sign-in that fails partway", () => {
  it("merges nothing when the token cannot be minted, so a retry moves every todo", async () => {
    const { server, account, todos, guestId, signIn, failNext } =
      await guestBeside("ada@example.com")
    todos.push({ userId: guestId })

    failNext(true)
    expect((await signIn("ada@example.com")).status).toBe(500)
    failNext(false)
    expect(server.db.users().find(({ id }) => id === guestId)).toMatchObject({
      primaryUserId: null
    })
    expect(todos).toEqual([{ userId: guestId }])
    todos.push({ userId: guestId })

    expect((await signIn("ada@example.com")).status).toBe(200)
    const accountId = required(account, "account").id
    expect(todos).toEqual([{ userId: accountId }, { userId: accountId }])
    expect(server.db.sessions().map(({ userId }) => userId)).toEqual([
      accountId,
      accountId
    ])
  })

  it("moves later todos when a merge recorded before a failure is retried", async () => {
    const { account, todos, lose, guestId, signIn } =
      await guestBeside("ada@example.com")
    const accountId = required(account, "account").id
    todos.push({ userId: guestId })
    lose.nextMerge = true

    expect((await signIn("ada@example.com")).status).toBe(500)
    expect(todos).toEqual([{ userId: accountId }])
    todos.push({ userId: guestId })

    expect((await signIn("ada@example.com")).status).toBe(200)
    expect(todos).toEqual([{ userId: accountId }, { userId: accountId }])
  })

  it("keeps the guest on its own row when the address is new", async () => {
    const { server, todos, guestId, refreshToken, signIn, failNext } =
      await guestBeside()
    todos.push({ userId: guestId })

    failNext(true)
    expect((await signIn("ada@example.com")).status).toBe(500)
    failNext(false)
    expect(await mintToken(server.auth, refreshToken, guestId)).toBeTruthy()

    const retried = await signIn("ada@example.com")
    expect(retried.status).toBe(200)
    expect(((await retried.json()) as { user: AuthUser }).user).toMatchObject({
      id: guestId,
      type: "user",
      emailAddress: "ada@example.com"
    })
    expect(todos).toEqual([{ userId: guestId }])
    expect(server.db.sessions().map(({ userId }) => userId)).toEqual([guestId])
  })
})
