import { beforeAll, describe, expect, it, vi } from "vitest"
import { openBrowser } from "./browser"
import { withServerFunctions } from "./start"

vi.mock("@tanstack/react-start", async (importOriginal) =>
  withServerFunctions(await importOriginal())
)

let browser: Awaited<ReturnType<typeof openBrowser>>
let data: typeof import("../src/lib/data")
let ada = ""
let grace = ""

const run = (sql: string, ...values: unknown[]) =>
  browser.database
    .prepare(sql)
    .bind(...values)
    .run()
const rows = async <Row>(sql: string, ...values: unknown[]) =>
  (
    await browser.database
      .prepare(sql)
      .bind(...values)
      .all<Row>()
  ).results

beforeAll(async () => {
  browser = await openBrowser()
  data = await import("../src/lib/data")
  grace = await browser.signUp("grace@example.test")
  await data.addTodo({ data: "grace's" })
  ada = await browser.signUp("ada@example.test")
  await data.addTodo({ data: "ada's" })

  for (const [userId, tag] of [
    [ada, "ada"],
    [grace, "grace"]
  ]) {
    await run(
      `insert into "identities" ("userId", "provider", "providerUserId") values (?, 'github', ?)`,
      userId,
      `github-${tag}`
    )
    await run(
      `insert into "passkeys" ("userId", "webauthnCredentialId", "webauthnAuthenticatorId", "cosePublicKey", "name")
       values (?, ?, 'authenticator', 'public-key', 'Laptop')`,
      userId,
      `credential-${tag}`
    )
  }
})

const graceTodo = async () =>
  (
    await rows<{ id: string; completed: number }>(
      `select "id", "completed" from "todos" where "userId" = ?`,
      grace
    )
  )[0]

describe("row ownership", () => {
  it("shows a signed-in caller only their own user", async () => {
    expect(await data.getUser()).toMatchObject({
      id: ada,
      emailAddress: "ada@example.test"
    })
  })

  it.each([
    ["sessions", () => data.listSessions()],
    ["identities", () => data.listIdentities()],
    ["passkeys", () => data.listPasskeys()],
    ["todos", () => data.listTodos()]
  ])("shows a signed-in caller only their own %s", async (table, list) => {
    const ids = (await list()).map(({ id }) => id)
    const owned = await rows<{ id: string }>(
      `select "id" from "${table}" where "userId" = ?`,
      ada
    )

    expect(ids.length).toBeGreaterThan(0)
    expect(ids.sort()).toEqual(owned.map(({ id }) => id).sort())
  })

  it("changes nothing when the todo belongs to somebody else", async () => {
    const theirs = await graceTodo()

    await data.setTodoCompleted({
      data: { id: theirs?.id ?? "", completed: true }
    })
    await data.deleteTodo({ data: theirs?.id ?? "" })

    expect(await graceTodo()).toEqual(theirs)
  })

  it("adds a todo to the caller only", async () => {
    await data.addTodo({ data: "another" })

    expect(
      await rows(`select "id" from "todos" where "userId" = ?`, grace)
    ).toHaveLength(1)
  })

  it("disconnects the caller's own provider, and never their password", async () => {
    const providers = () =>
      rows<{ provider: string; userId: string }>(
        `select "provider", "userId" from "identities" order by "userId" = ?, "provider"`,
        ada
      )
    const before = await providers()

    for (const { id } of await rows<{ id: string }>(
      `select "id" from "identities"`
    )) {
      await data.disconnectIdentity({ data: id })
    }

    expect(await providers()).toEqual(
      before.filter(
        ({ provider, userId }) => userId !== ada || provider === "password"
      )
    )
  })

  it("renames only the caller", async () => {
    await data.updateName({ data: "Ada" })

    expect(
      await rows(`select "id", "name" from "users" order by "name"`)
    ).toEqual([
      { id: grace, name: null },
      { id: ada, name: "Ada" }
    ])
  })

  it("refuses a token it did not sign", async () => {
    const [header, payload, signature = ""] = (
      (await browser.authClient.getToken()) ?? ""
    ).split(".")
    const forged = `${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`
    vi.spyOn(browser.authClient, "getToken").mockResolvedValueOnce(
      `${header}.${payload}.${forged}`
    )

    await expect(data.listTodos()).rejects.toThrow("Unauthorized")
  })

  it("refuses a caller with no session at all", async () => {
    await openBrowser()
    const signedOut = await import("../src/lib/data")

    await expect(signedOut.listTodos()).rejects.toBeInstanceOf(
      signedOut.AuthRequiredError
    )
  })
})
