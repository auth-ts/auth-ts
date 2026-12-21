import { createAuthDatabase } from "@auth-ts/auth"
import { db } from "./database"

const client = db.$client

export const authDatabase = createAuthDatabase({
  dialect: "postgresql",
  query: (statement, params) => client.query(statement, params, { arrayMode: true }),
  execute: (statement, params) => client.query(statement, params),
  transaction: (statements) =>
    client.transaction(
      statements.map(({ statement, params }) => client.query(statement, params)),
      { arrayMode: true, isolationLevel: "RepeatableRead" }
    )
})
