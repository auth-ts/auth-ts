import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

type Browser = Awaited<ReturnType<typeof openBrowser>>

// Runs as the Data API would.
async function asUser<Result>(
  { database }: Browser,
  userId: string,
  run: () => Promise<Result>
) {
  await database.exec(
    `set role authenticated; select set_config('test.userId', '${userId}', false)`
  )
  try {
    return await run()
  } finally {
    await database.exec("reset role; reset test.userId")
  }
}

async function addTodo(browser: Browser, title: string) {
  const userId = await browser.userId()
  await asUser(browser, userId, () =>
    browser.database.query(`insert into "todos" ("title") values ($1)`, [title])
  )

  return userId
}

async function todosOf(browser: Browser, userId: string) {
  const { rows } = await asUser(browser, userId, () =>
    browser.database.query<{ title: string }>(
      `select "title" from "todos" order by "title"`
    )
  )

  return rows.map(({ title }) => title)
}

describe("a guest's todos", () => {
  it("stay theirs when they become a new account", async () => {
    const browser = await openBrowser()
    await browser.authClient.signInAsGuest()
    const guest = await addTodo(browser, "made as a guest")

    const account = await browser.signUp("ada@example.test")

    expect(account).toBe(guest)
    expect(await todosOf(browser, account)).toEqual(["made as a guest"])
  })

  it("move to the existing account they sign in to", async () => {
    const browser = await openBrowser()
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
  })

  it("cannot be moved or read by another signed-in user", async () => {
    const browser = await openBrowser()
    const ada = await browser.signUp("ada@example.test")
    await addTodo(browser, "ada's")
    await browser.authClient.signOut()
    const grace = await browser.signUp("grace@example.test")
    await addTodo(browser, "grace's")

    expect(await todosOf(browser, grace)).toEqual(["grace's"])
    const taken = await asUser(browser, grace, () =>
      browser.database.query(
        `update "todos" set "userId" = $1 returning "id"`,
        [grace]
      )
    )
    expect(taken.rows).toHaveLength(1)
    await expect(
      asUser(browser, grace, () =>
        browser.database.query(`update "todos" set "userId" = $1`, [ada])
      )
    ).rejects.toThrow(/row-level security/)
    for (const [merged, into] of [
      [grace, ada],
      [ada, grace]
    ]) {
      await expect(
        asUser(browser, grace, () =>
          browser.database.query(
            `update "users" set "primaryUserId" = $1 where "id" = $2`,
            [into, merged]
          )
        )
      ).rejects.toThrow(/permission denied/)
    }
    expect(await todosOf(browser, ada)).toEqual(["ada's"])
    expect(await todosOf(browser, grace)).toEqual(["grace's"])
  })
})
