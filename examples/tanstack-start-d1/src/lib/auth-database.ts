import { createAuthDatabase } from "@auth-ts/auth"
import { env } from "cloudflare:workers"

export const authDatabase = createAuthDatabase({
  plural: true,
  camelCase: true,
  query: (statement, params) =>
    env.DB.prepare(statement)
      .bind(...params)
      .raw(),
  execute: (statement, params) =>
    env.DB.prepare(statement)
      .bind(...params)
      .run(),
  async transaction(statements) {
    const results = await env.DB.batch(
      statements.map(({ statement, params }) => env.DB.prepare(statement).bind(...params))
    )
    return results.map(({ results }) => results.map((row) => Object.values(row as object)))
  }
})
