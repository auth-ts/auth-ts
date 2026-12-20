import { afterEach, describe, expect, it, vi } from "vitest"
import type { Duration } from "../../src/lib/parse-duration"
import { issueSession } from "../../src/session/issue-session"
import { resolveSession } from "../../src/session/resolve-session"
import { createTestInternals } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import {
  action,
  readRefreshCookie,
  refreshCookie,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

const MINUTE = 60_000

afterEach(() => {
  vi.useRealTimers()
})

async function signedIn(ttl?: Duration) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
  const { internals, db } = await createTestInternals(
    ttl ? { session: { ttl } } : {}
  )
  const user = await insertUser(db, { email: "ada@example.com" })
  const issued = await issueSession(internals, {
    user,
    amr: ["otp"],
    headers: new Headers()
  })
  const token = required(readRefreshCookie(issued), "refresh cookie").value
  const headers = new Headers({
    cookie: `${refreshCookie(user.id, token)}=${token}`
  })
  const start = Date.now()

  return {
    db,
    useAt: async (minutes: number) => {
      vi.setSystemTime(start + minutes * MINUTE)
      return (await resolveSession(internals, headers)).resolved
    },
    lastWrite: () =>
      (required(db.sessions()[0], "session").updatedAt.getTime() - start) /
      MINUTE
  }
}

describe("the session write threshold", () => {
  it("keeps a 30 minute session alive when used every few minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const server = await createTestServer({ session: { ttl: "30m" } })
    const { user, refreshToken } = await signInWithCode(server)
    const start = Date.now()

    for (const minutes of [10, 20, 29, 31, 45, 59, 73]) {
      vi.setSystemTime(start + minutes * MINUTE)
      const response = await server.auth.handler(
        action(
          "get_access_token",
          {},
          { cookies: { [refreshCookie(user.id, refreshToken)]: refreshToken } }
        )
      )
      expect(await valuesOf(response), `minute ${minutes}`).toMatchObject({
        user: { id: user.id }
      })
    }
  })

  it("writes a 30 minute session once half its lifetime has passed", async () => {
    const session = await signedIn("30m")

    expect(await session.useAt(14)).not.toBeNull()
    expect(session.lastWrite()).toBe(0)
    expect(await session.useAt(15)).not.toBeNull()
    expect(session.lastWrite()).toBe(15)
    expect(await session.useAt(29)).not.toBeNull()
    expect(session.lastWrite()).toBe(15)
    expect(await session.useAt(44)).not.toBeNull()
    expect(session.lastWrite()).toBe(44)
    expect(await session.useAt(75)).toBeNull()
  })

  it("slides a session that lasts exactly one hour", async () => {
    const session = await signedIn("1h")

    expect(await session.useAt(29)).not.toBeNull()
    expect(session.lastWrite()).toBe(0)
    expect(await session.useAt(30)).not.toBeNull()
    expect(session.lastWrite()).toBe(30)
    expect(await session.useAt(61)).not.toBeNull()
    expect(session.lastWrite()).toBe(61)
  })

  it("still writes the default session once an hour", async () => {
    const session = await signedIn()

    expect(await session.useAt(59)).not.toBeNull()
    expect(session.lastWrite()).toBe(0)
    expect(await session.useAt(60)).not.toBeNull()
    expect(session.lastWrite()).toBe(60)
    expect(await session.useAt(119)).not.toBeNull()
    expect(session.lastWrite()).toBe(60)
    expect(await session.useAt(120)).not.toBeNull()
    expect(session.lastWrite()).toBe(120)
  })
})
