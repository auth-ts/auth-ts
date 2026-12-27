import { DatabaseConstraintError } from "@auth-ts/auth/adapters"
import { MongoDatabase } from "@auth-ts/auth/adapters/mongodb"
import { exports } from "cloudflare:workers"

export const database = new MongoDatabase(async (steps) => {
  const response = await exports.MongoDBConnection.getByName("mongodb").run(steps)

  if ("constraintError" in response) {
    throw new DatabaseConstraintError(response.constraintError)
  }

  return response.results
})
