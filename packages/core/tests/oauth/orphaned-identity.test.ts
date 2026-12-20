import { afterEach, describe, expect, it, vi } from "vitest"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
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

async function setup() {
  const context = await createTestServer({
    baseURL: "https://app.example.com",
    database: createMemoryDatabase({ transaction: false }),
    guest: true,
    providers: {
      github: { clientId: "client-id", clientSecret: "client-secret" }
    }
  })

  const signIn = async (cookies: Record<string, string> = {}) => {
    const start = await context.auth.handler(
      request("POST", "/api/auth/sign-in/provider/github")
    )
    const stateCookie = required(
      readSetCookies(start).get(STATE_COOKIE),
      "state cookie"
    ).value
    const { state } = decodeState(stateCookie)
    stubGitHub({
      id: 4242,
      emails: [{ email: "ada@example.com", primary: true, verified: true }]
    })
    const response = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie, ...cookies }
      })
    )
    vi.restoreAllMocks()

    return new URL(
      required(response.headers.get("location"), "location"),
      "https://app.example.com"
    ).searchParams.get("error")
  }

  return { ...context, signIn }
}

async function relinkedBeforeTheDrop() {
  const context = await setup()
  const { db, signIn } = context
  expect(await signIn()).toBeNull()
  const [first] = db.users()
  await db.delete({
    table: "users",
    where: { id: { eq: required(first, "user").id } }
  })
  const other = await insertUser(db, { emailAddress: "grace@example.com" })
  beforeWrite(db, async (write) => {
    if ("delete" in write && write.delete.table === "identities") {
      await db.update({
        table: "identities",
        where: {},
        values: { userId: other.id }
      })
    }
  })

  return { ...context, other }
}

describe("an identity whose user is gone", () => {
  it("is dropped, and the provider account signs in as a new user", async () => {
    const { db, signIn } = await setup()
    expect(await signIn()).toBeNull()
    const [first] = db.users()
    await db.delete({
      table: "users",
      where: { id: { eq: required(first, "user").id } }
    })

    expect(await signIn()).toBeNull()

    const [user] = db.users()
    expect(db.users()).toHaveLength(1)
    expect(user?.id).not.toBe(first?.id)
    expect(db.rows("identities")).toHaveLength(1)
    expect(db.rows("identities")[0]?.userId).toBe(user?.id)
  })

  it("is kept when another user relinks it first, and creates no user", async () => {
    const { db, signIn, other } = await relinkedBeforeTheDrop()

    const error = await signIn()

    expect(db.users()).toEqual([other])
    expect(error).toBe("providerConflict")
    expect(db.rows("identities")).toHaveLength(1)
    expect(db.rows("identities")[0]?.userId).toBe(other.id)
  })

  it("leaves a guest as it was when another user relinks it first", async () => {
    const { auth, db, signIn, other } = await relinkedBeforeTheDrop()
    const started = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const refresh = required(readRefreshCookie(started), "refresh").value
    const guest = structuredClone(
      required(
        db.users().find(({ type }) => type === "guest"),
        "guest"
      )
    )

    const error = await signIn(refreshCookieFor(refresh))

    expect(db.users()).toEqual([other, guest])
    expect(error).toBe("providerConflict")
    expect(db.rows("identities")[0]?.userId).toBe(other.id)
  })
})
