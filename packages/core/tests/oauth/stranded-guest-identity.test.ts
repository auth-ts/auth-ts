import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

afterEach(() => {
  vi.restoreAllMocks()
})

async function strandedGuest(transaction: boolean) {
  const database = createMemoryDatabase({ transaction })
  let armed = true
  let down = false
  for (const method of ["select", "insert", "update", "delete"] as const) {
    const run = database[method].bind(database) as (
      input: never
    ) => Promise<never>
    database[method] = (async (input: {
      table: string
      values?: { type?: string }
    }) => {
      if (armed && input.table === "users" && input.values?.type === "user") {
        armed = false
        down = true
      }
      if (down) throw new Error("connection refused")
      return run(input as never)
    }) as never
  }
  const context = await createTestServer({
    baseURL: "https://app.example.com",
    database,
    guest: true,
    providers: {
      github: { clientId: "client-id", clientSecret: "client-secret" }
    }
  })
  const { auth, db } = context

  const signIn = async (cookies: Record<string, string> = {}) => {
    const start = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/github")
    )
    const stateCookie = required(
      readSetCookies(start).get(STATE_COOKIE),
      "state cookie"
    ).value
    const { state } = decodeState(stateCookie)
    stubGitHub({
      id: 4242,
      name: "Ada",
      emails: [{ email: "ada@example.com", primary: true, verified: true }]
    })
    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie, ...cookies }
      })
    )
    vi.restoreAllMocks()
    const location = response.headers.get("location")
    const refresh = readRefreshCookie(response)

    return {
      error: location
        ? new URL(location, "https://app.example.com").searchParams.get("error")
        : response.status,
      userId: refresh ? db.rows("sessions").at(-1)?.userId : undefined
    }
  }

  const started = await auth.handler(request("POST", "/api/auth/sign-in/guest"))
  const { user: guest } = (await started.json()) as { user: AuthUser }
  const cookies = refreshCookieFor(
    required(readRefreshCookie(started), "refresh").value
  )

  expect((await signIn(cookies)).error).toBe(500)
  down = false
  expect(db.rows("identities")[0]?.userId).toBe(guest.id)

  return { ...context, guest, cookies, signIn }
}

describe.each([true, false])(
  "a provider identity left on a guest by a failed conversion (transaction: %s)",
  (transaction) => {
    it.each([
      ["the guest's browser", true],
      ["another browser", false]
    ])(
      "finishes the guest's conversion when %s retries",
      async (_name, fromGuest) => {
        const { db, guest, cookies, signIn } = await strandedGuest(transaction)

        expect(await signIn(fromGuest ? cookies : {})).toEqual({
          error: null,
          userId: guest.id
        })

        expect(db.users()).toHaveLength(1)
        expect(db.users()[0]).toMatchObject({
          id: guest.id,
          type: "user",
          emailAddress: "ada@example.com",
          name: "Ada",
          primaryUserId: null
        })
        expect(db.rows("identities")).toHaveLength(1)
        expect(db.rows("identities")[0]?.userId).toBe(guest.id)
      }
    )

    it("links the user who took the email since, and merges the guest into it", async () => {
      const { db, guest, cookies, signIn } = await strandedGuest(transaction)
      const ada = await insertUser(db, { emailAddress: "ada@example.com" })

      expect(await signIn(cookies)).toEqual({ error: null, userId: ada.id })

      expect(db.rows("identities")).toHaveLength(1)
      expect(db.rows("identities")[0]?.userId).toBe(ada.id)
      expect(db.users().find(({ id }) => id === guest.id)).toMatchObject({
        type: "guest",
        emailAddress: null,
        primaryUserId: ada.id
      })
    })

    it("does not sign in as the guest once it is merged", async () => {
      const { db, guest, signIn } = await strandedGuest(transaction)
      const other = await insertUser(db, { emailAddress: "grace@example.com" })
      await db.update({
        table: "users",
        where: { id: { eq: guest.id } },
        values: { primaryUserId: other.id }
      })

      const { error, userId } = await signIn()

      expect(error).toBeNull()
      expect([guest.id, other.id]).not.toContain(userId)
      expect(db.users().find(({ id }) => id === userId)).toMatchObject({
        type: "user",
        emailAddress: "ada@example.com"
      })
      expect(db.rows("identities")).toHaveLength(1)
      expect(db.rows("identities")[0]?.userId).toBe(userId)
    })
  }
)
