import { beforeAll, expect, it, vi } from "vitest"
import { openBrowser } from "./browser"
import { withServerFunctions } from "./start"

vi.mock("@tanstack/react-start", async (importOriginal) =>
  withServerFunctions(await importOriginal())
)

let browser: Awaited<ReturnType<typeof openBrowser>>
let data: typeof import("../src/lib/data")
let ada = ""

beforeAll(async () => {
  browser = await openBrowser()
  data = await import("../src/lib/data")
  ada = await browser.signUp("ada@example.test")
})

it("lists only sessions within their lifetime", async () => {
  const day = 24 * 60 * 60 * 1000
  const at = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * day).toISOString()
  for (const [id, daysAgo] of [
    ["expired", 11],
    ["recent", 9]
  ] as const) {
    await browser.database
      .prepare(
        `insert into "sessions" ("id", "userId", "secretHash", "createdAt", "updatedAt") values (?, ?, 'hash', ?, ?)`
      )
      .bind(id, ada, at(20), at(daysAgo))
      .run()
  }

  const ids = (await data.listSessions()).map(({ id }) => id)

  expect(ids).toContain("recent")
  expect(ids).not.toContain("expired")
  expect(ids).toHaveLength(2)
})
