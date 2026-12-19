import { describe, expect, it, vi } from "vitest"
import { openBrowser } from "./browser"
import { withServerFunctions } from "./start"

vi.mock("@tanstack/react-start", async (importOriginal) =>
  withServerFunctions(await importOriginal())
)

type Browser = Awaited<ReturnType<typeof openBrowser>>

async function open() {
  const browser = await openBrowser()
  const data = await import("../src/lib/data")

  return { ...browser, data }
}

async function addTodo(
  browser: Browser & { data: typeof import("../src/lib/data") },
  title: string
) {
  await browser.data.addTodo({ data: title })

  return browser.userId()
}

async function todosOf({ database }: Browser, userId: string) {
  const { results } = await database
    .prepare(`select "title" from "todos" where "userId" = ? order by "title"`)
    .bind(userId)
    .all<{ title: string }>()

  return results.map(({ title }) => title)
}

describe("a guest's todos", () => {
  it("stay theirs when they become a new account", async () => {
    const browser = await open()
    await browser.authClient.signInAsGuest()
    const guest = await addTodo(browser, "made as a guest")

    const account = await browser.signUp("ada@example.test")

    expect(account).toBe(guest)
    expect(await todosOf(browser, account)).toEqual(["made as a guest"])
  })

  it("move to the existing account they sign in to", async () => {
    const browser = await open()
    const account = await browser.signUp("ada@example.test")
    await addTodo(browser, "made in the account")
    await browser.authClient.signOut()
    await browser.authClient.signInAsGuest()
    const guest = await addTodo(browser, "made as a guest")

    await browser.authClient.sendSignInCode({
      emailAddress: "ada@example.test"
    })
    await browser.authClient.signInWithCode({ code: browser.code() })

    expect(await browser.userId()).toBe(account)
    expect(guest).not.toBe(account)
    expect(await todosOf(browser, account)).toEqual([
      "made as a guest",
      "made in the account"
    ])
    expect(await todosOf(browser, guest)).toEqual([])
    expect(
      (await browser.data.listTodos()).map(({ title }) => title).sort()
    ).toEqual(["made as a guest", "made in the account"])
  })

  it("move again when a retried sign-in sets primaryUserId to the same value", async () => {
    const browser = await open()
    const account = await browser.signUp("ada@example.test")
    await browser.authClient.signOut()
    await browser.authClient.signInAsGuest()
    const guest = await addTodo(browser, "made as a guest")
    await browser.database
      .prepare(
        `update "users" set "type" = 'guest', "primaryUserId" = ? where "id" = ?`
      )
      .bind(account, guest)
      .run()
    await browser.database
      .prepare(`insert into "todos" ("userId", "title") values (?, 'late')`)
      .bind(guest)
      .run()

    await browser.database
      .prepare(`update "users" set "primaryUserId" = ? where "id" = ?`)
      .bind(account, guest)
      .run()

    expect(await todosOf(browser, account)).toEqual(["late", "made as a guest"])
  })

  it("stay put when a user who is not a guest gets a primaryUserId", async () => {
    const browser = await open()
    const grace = await browser.signUp("grace@example.test")
    await addTodo(browser, "grace's")
    await browser.authClient.signOut()
    const ada = await browser.signUp("ada@example.test")

    await browser.database
      .prepare(`update "users" set "primaryUserId" = ? where "id" = ?`)
      .bind(ada, grace)
      .run()

    expect(await todosOf(browser, grace)).toEqual(["grace's"])
    expect(await todosOf(browser, ada)).toEqual([])
  })
})
