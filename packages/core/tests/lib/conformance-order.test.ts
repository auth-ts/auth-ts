import { afterEach, expect, it, vi } from "vitest"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { authDatabaseChecks } from "../../src/testing"

afterEach(() => {
  vi.useRealTimers()
})

it("orders times whose digit counts differ", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(999_999_900_000)
  const check = authDatabaseChecks.find(
    ({ name }) => name === "select honours limit and both directions of orderBy"
  )

  await expect(check?.run(createMemoryDatabase())).resolves.toBeUndefined()
})
