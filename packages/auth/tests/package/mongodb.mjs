import assert from "node:assert/strict"
import { DatabaseConstraintError } from "@auth-ts/auth"
import { MongoDatabase, runSteps } from "@auth-ts/auth/adapters/mongodb"
import { MongoServerError } from "mongodb"

// Fails like MongoDB does when a unique value is taken, so this needs no server.
const client = {
  db: () => ({}),
  async withSession() {
    throw new MongoServerError({ code: 11000 })
  }
}

for (const database of [
  new MongoDatabase(client),
  new MongoDatabase((steps) => runSteps(client, steps))
]) {
  await assert.rejects(
    database.insert("user", { values: { id: "a", createdAt: 1, updatedAt: 1 } }),
    DatabaseConstraintError
  )
}

console.log(`Loaded the MongoDB adapter on Node ${process.version}.`)
