import assert from "node:assert/strict"
import * as auth from "@auth-ts/auth"
import { DatabaseConstraintError, parent, relatedVerificationActions } from "@auth-ts/auth/adapters"
import { readUserId, withLogging } from "./typed_adapter.ts"

for (const name of ["DatabaseConstraintError", "parent", "relatedVerificationActions"]) {
  assert.equal(name in auth, false)
}

assert.deepEqual(parent("userId"), { parent: "userId" })
assert(relatedVerificationActions.includes("identity_verification"))

const transactions = []

const database = withLogging(
  {
    async query() {
      throw new Error("UNIQUE constraint failed")
    },
    async transaction() {
      return [[["a"]]]
    }
  },
  { dialect: "sqlite" },
  (steps) => transactions.push(steps)
)

assert.equal(await readUserId(database, "a"), "a")
assert.deepEqual(transactions, [[{ findOne: "user", where: { id: "a" }, select: ["id"] }]])
await assert.rejects(database.insert("user", { values: { id: "a" } }), DatabaseConstraintError)
