import { afterEach, describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import {
  action,
  readSetCookies,
  refreshCookie,
  valuesOf
} from "../helpers/request"

const HOUR = 60 * 60 * 1000

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function revokedWhileSliding(waitUntil: boolean) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
  const deferred: Promise<unknown>[] = []
  const server = await createTestServer(
    waitUntil ? { waitUntil: (work) => void deferred.push(work) } : {}
  )
  const { user, refreshToken } = await signInWithCode(server)
  vi.setSystemTime(Date.now() + 2 * HOUR)
  const update = server.db.update.bind(server.db)
  const slides = vi
    .spyOn(server.db, "update")
    .mockImplementation(async (query) => {
      if (query.table === "sessions") {
        await server.db.delete({ table: "sessions", where: {} })
      }
      return update(query)
    })

  return { server, user, refreshToken, slides, deferred }
}

describe.each([false, true])("waitUntil %s", (waitUntil) => {
  it("mints nothing from the cookie of a session revoked mid-slide", async () => {
    const { server, user, refreshToken, slides } =
      await revokedWhileSliding(waitUntil)
    const name = refreshCookie(user.id, refreshToken)

    const response = await server.auth.handler(
      action(
        "get_access_token",
        {},
        {
          cookies: { [name]: refreshToken }
        }
      )
    )

    expect(slides).toHaveBeenCalled()
    expect(await valuesOf(response)).toBeNull()
    expect(readSetCookies(response).get(name)?.attributes).toContain(
      "Max-Age=0"
    )
  })

  it("mints nothing from the bearer token of a session revoked mid-slide", async () => {
    const { server, refreshToken, slides } =
      await revokedWhileSliding(waitUntil)

    const response = await server.auth.handler(
      action(
        "get_access_token",
        {},
        {
          token: refreshToken,
          headers: { "x-auth-transport": "bearer" }
        }
      )
    )

    expect(slides).toHaveBeenCalled()
    expect(response.status).toBe(401)
  })

  it("leaves a session that is not due unwritten", async () => {
    const { server, user, refreshToken, slides } =
      await revokedWhileSliding(waitUntil)
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))

    const response = await server.auth.handler(
      action(
        "get_access_token",
        {},
        {
          cookies: { [refreshCookie(user.id, refreshToken)]: refreshToken }
        }
      )
    )

    expect(slides).not.toHaveBeenCalled()
    expect(await valuesOf(response)).toMatchObject({ user: { id: user.id } })
  })
})
