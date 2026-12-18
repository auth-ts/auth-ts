import {
  type AuthDatabaseOperator,
  type AuthDeleteInput,
  type AuthInsertInput,
  type AuthOrderBy,
  type AuthTable,
  type AuthUpdateInput,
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
import type { AnyPgTable } from "drizzle-orm/pg-core"

import { db } from "../db/db"
import * as schema from "../db/schema"

const authSchema = schema satisfies Record<AuthTable, AnyPgTable>

const columnsOf = (table: AuthTable): Record<string, Column> =>
  getColumns(authSchema[table])

// Postgres throws on a malformed uuid
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const buildWhere = (table: AuthTable, where: AuthWhere<"string">) => {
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

const buildOrderBy = (table: AuthTable, orderBy: AuthOrderBy) => {
  const columns = columnsOf(table)

  return Object.entries(orderBy).map(([name, direction]) =>
    orderByOperators[direction](columns[name])
  )
}

const insertQuery = ({ table, values }: AuthInsertInput<"string">) =>
  db.insert(authSchema[table]).values(values).returning()

const updateQuery = ({ table, where, values }: AuthUpdateInput<"string">) =>
  db
    .update(authSchema[table])
    .set(values)
    .where(buildWhere(table, where))
    .returning()

const deleteQuery = ({ table, where }: AuthDeleteInput<"string">) =>
  db.delete(authSchema[table]).where(buildWhere(table, where)).returning()

export const authDatabase = defineAuthDatabase({
  timestamps: "string",
  select: ({ table, where, limit, orderBy }) =>
    db
      .select()
      .from(authSchema[table])
      .where(buildWhere(table, where))
      .orderBy(...buildOrderBy(table, orderBy))
      .limit(limit),
  insert: (input) => insertQuery(input).then((rows) => rows[0]),
  update: updateQuery,
  delete: deleteQuery,
  async transaction(writes) {
    const [first, ...rest] = writes.map((write) =>
      "insert" in write
        ? insertQuery(write.insert)
        : "update" in write
          ? updateQuery(write.update)
          : deleteQuery(write.delete)
    )
    if (!first) return []
    const results = await db.batch([first, ...rest])

    return writes.map((write, index) =>
      "insert" in write ? results[index]?.[0] : results[index]
    )
  }
})
