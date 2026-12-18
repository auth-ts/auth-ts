import {
  type AuthWhere,
  type AuthWrite,
  defineAuthDatabase
} from "@auth-ts/core"
import { Pool, type PoolClient } from "pg"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

const operators: Record<string, string> = { eq: "=", lt: "<", gt: ">" }

function buildWhere(where: AuthWhere, params: unknown[]) {
  const clauses = Object.entries(where).flatMap(([column, condition]) =>
    Object.entries(condition).map(([operator, value]) => {
      if (operator === "eq" && value === null) {
        return `"${column}" IS NULL`
      }
      params.push(value)
      return `"${column}" ${operators[operator]} $${params.length}`
    })
  )

  return clauses.join(" and ") || "true"
}

// Postgres throws on a malformed uuid
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidColumns = [
  "id",
  "userId",
  "sessionId",
  "primaryUserId",
  "verifyingActionId",
  "passkeyId"
]

function matchesNothing(where: AuthWhere) {
  return Object.entries(where).some(
    ([column, condition]) =>
      uuidColumns.includes(column) &&
      "eq" in condition &&
      condition.eq !== null &&
      !uuid.test(String(condition.eq))
  )
}

async function run(client: Pool | PoolClient, write: AuthWrite) {
  if ("insert" in write) {
    const { table, values } = write.insert
    const columns = Object.keys(values).map((column) => `"${column}"`)
    const placeholders = columns.map((_, index) => `$${index + 1}`)
    const { rows } = await client.query(
      `insert into "${table}" (${columns.join(", ")}) values (${placeholders.join(", ")}) returning *`,
      Object.values(values)
    )
    return rows[0]
  }

  if ("update" in write) {
    const { table, where, values } = write.update
    if (matchesNothing(where)) return []
    const params = Object.values(values)
    const set = Object.keys(values)
      .map((column, index) => `"${column}" = $${index + 1}`)
      .join(", ")
    const { rows } = await client.query(
      `update "${table}" set ${set} where ${buildWhere(where, params)} returning *`,
      params
    )
    return rows
  }

  const { table, where } = write.delete
  if (matchesNothing(where)) return []
  const params: unknown[] = []
  const { rows } = await client.query(
    `delete from "${table}" where ${buildWhere(where, params)} returning *`,
    params
  )
  return rows
}

export const authDatabase = defineAuthDatabase({
  async select({ table, where, limit, orderBy }) {
    if (matchesNothing(where)) return []
    const params: unknown[] = []
    const order = Object.entries(orderBy)
      .map(([column, direction]) => `"${column}" ${direction}`)
      .join(", ")
    const { rows } = await pool.query(
      `select * from "${table}" where ${buildWhere(where, params)} order by ${order} limit ${limit}`,
      params
    )
    return rows
  },

  insert: (input) => run(pool, { insert: input }),
  update: (input) => run(pool, { update: input }),
  delete: (input) => run(pool, { delete: input }),

  async transaction(writes) {
    const client = await pool.connect()
    let broken = false
    try {
      await client.query("begin")
      const results = []
      for (const write of writes) results.push(await run(client, write))
      await client.query("commit")
      return results
    } catch (error) {
      try {
        await client.query("rollback")
      } catch {
        broken = true
      }
      throw error
    } finally {
      client.release(broken)
    }
  }
})
