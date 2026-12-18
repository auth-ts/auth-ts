// @noStaticSemanticInfo
import {
  type AuthDatabaseOperator,
  type AuthOrderBy,
  type AuthTable,
  type AuthWhere,
  defineAuthDatabase
} from "@auth-ts/core"
import {
  and,
  type Column,
  getColumns,
  isNull,
  operators,
  orderByOperators,
  sql
} from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import {
  identities,
  passkeys,
  rateLimits,
  sessions,
  users,
  verifications
} from "./schema"

const db = drizzle(process.env.DATABASE_URL as string)

const tables = {
  users,
  sessions,
  verifications,
  passkeys,
  rateLimits,
  identities
}

const columnsOf = (table: AuthTable): Record<string, Column> =>
  getColumns(tables[table])

// Postgres throws on a malformed uuid
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const buildWhere = (table: AuthTable, where: AuthWhere) => {
  const columns = columnsOf(table)

  return and(
    ...Object.entries(where).flatMap(([name, condition]) =>
      Object.entries(condition).map(([operator, value]) =>
        operator === "eq" && value === null
          ? isNull(columns[name])
          : columns[name].getSQLType() === "uuid" && !uuid.test(String(value))
            ? sql`false`
            : operators[operator as AuthDatabaseOperator](columns[name], value)
      )
    )
  )
}

const buildOrderBy = (table: AuthTable, orderBy: AuthOrderBy) =>
  Object.entries(orderBy).map(([name, direction]) =>
    orderByOperators[direction](columnsOf(table)[name])
  )

export const authDatabase = defineAuthDatabase({
  select: ({ table, where, limit, orderBy }) =>
    db
      .select()
      .from(tables[table])
      .where(buildWhere(table, where))
      .orderBy(...buildOrderBy(table, orderBy))
      .limit(limit),
  insert: ({ table, values }) =>
    db
      .insert(tables[table])
      .values(values)
      .returning()
      .then((rows) => rows[0]),
  update: ({ table, where, values }) =>
    db
      .update(tables[table])
      .set(values)
      .where(buildWhere(table, where))
      .returning(),
  delete: ({ table, where }) =>
    db.delete(tables[table]).where(buildWhere(table, where)).returning(),
  transaction: (writes) =>
    db.transaction(async (tx) => {
      const results = []
      for (const write of writes) {
        if ("insert" in write) {
          const { table, values } = write.insert
          const [row] = await tx
            .insert(tables[table])
            .values(values)
            .returning()
          results.push(row)
        } else if ("update" in write) {
          const { table, where, values } = write.update
          results.push(
            await tx
              .update(tables[table])
              .set(values)
              .where(buildWhere(table, where))
              .returning()
          )
        } else {
          const { table, where } = write.delete
          results.push(
            await tx
              .delete(tables[table])
              .where(buildWhere(table, where))
              .returning()
          )
        }
      }
      return results
    })
})
