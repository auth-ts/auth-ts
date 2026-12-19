import { expect, it } from "vitest"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { authDatabaseChecks } from "../../src/testing"

it("catches an adapter whose null match on name or image never matches", async () => {
  const db = createMemoryDatabase()
  const check = authDatabaseChecks.find(
    ({ name }) => name === "an empty name or image fills once, matching null"
  )

  await expect(
    check?.run({
      ...db,
      update: async (input) =>
        input.table === "users" &&
        ("name" in input.where || "image" in input.where)
          ? []
          : db.update(input)
    })
  ).rejects.toThrow(/exactly one row/)
})
