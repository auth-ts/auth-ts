import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthDirection,
  AuthRow,
  AuthSession,
  AuthTable,
  AuthUser
} from "../core/auth-database"

/** An in-memory {@link AuthDatabase} with helpers for tests. */
export interface MemoryDatabase extends AuthDatabase {
  /** Every stored row of a table, in insertion order. */
  rows<T extends AuthTable>(
    table: T
  ): AuthRow<"date", AdditionalFieldsSchema, T>[]
  /** Every stored user, in insertion order. */
  users(): AuthUser[]
  /** Every stored session, in insertion order. */
  sessions(): AuthSession[]
  /** Empties every table. */
  reset(): void
}

type StoredRow = Record<string, unknown> & { id: string }

// The unique constraints the contract requires.
const UNIQUE_COLUMNS: { [T in AuthTable]?: string[][] } = {
  users: [["emailAddress"], ["phoneNumber"]],
  passkeys: [["webauthnCredentialId"]],
  rateLimits: [["key"]],
  identities: [["provider", "providerUserId"]]
}

// Nulls sort last in either direction.
function compare(left: unknown, right: unknown) {
  if (left === right) return 0
  if (left === null || left === undefined) return 1
  if (right === null || right === undefined) return -1
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime()
  }
  if (typeof left === "number" && typeof right === "number") return left - right

  return String(left) < String(right) ? -1 : 1
}

/**
 * Creates an in-memory implementation of the database contract.
 *
 * The library's own suite runs against this same object, so your tests see
 * the semantics core is verified with, unique constraints included.
 * Pass `{ transaction: false }` for a database without `transaction`.
 */
export function createMemoryDatabase(
  options: { transaction?: boolean } = {}
): MemoryDatabase {
  let tables = new Map<AuthTable, Map<string, StoredRow>>()

  const tableOf = (table: AuthTable) => {
    let rows = tables.get(table)
    if (!rows) {
      rows = new Map()
      tables.set(table, rows)
    }
    return rows
  }

  const order = (stored: unknown, bound: unknown) =>
    stored instanceof Date && bound instanceof Date
      ? stored.getTime() - bound.getTime()
      : Number(stored) - Number(bound)

  const operators: Record<
    string,
    (stored: unknown, value: unknown) => boolean
  > = {
    eq: (stored, value) =>
      stored instanceof Date && value instanceof Date
        ? stored.getTime() === value.getTime()
        : stored === value,
    lt: (stored, bound) => order(stored, bound) < 0,
    gt: (stored, bound) => order(stored, bound) > 0
  }

  const matches = (row: StoredRow, where: Record<string, unknown>) =>
    Object.entries(where).every(([column, condition]) =>
      Object.entries(condition as Record<string, unknown>).every(
        ([operator, value]) => operators[operator]?.(row[column], value)
      )
    )

  const find = (table: AuthTable, where: Record<string, unknown>) =>
    [...tableOf(table).values()].filter((row) => matches(row, where))

  const violation = (table: AuthTable, columns: string[]) =>
    new Error(
      `duplicate key value violates unique constraint on ${table}(${columns.join(", ")})`
    )

  const assertUnique = (
    table: AuthTable,
    rows: Map<string, StoredRow>,
    row: StoredRow
  ) => {
    for (const columns of UNIQUE_COLUMNS[table] ?? []) {
      const values = columns.map((column) => row[column])
      if (values.some((value) => value === null || value === undefined))
        continue

      const conflicting = [...rows.values()].some(
        (stored) =>
          stored.id !== row.id &&
          columns.every((column, index) => stored[column] === values[index])
      )
      if (conflicting) throw violation(table, columns)
    }
  }

  const apply = {
    insert({ table, values }: { table: AuthTable; values: object }) {
      const stored: StoredRow = {
        ...values,
        id: (values as { id?: string }).id ?? crypto.randomUUID()
      }
      if (tableOf(table).has(stored.id)) throw violation(table, ["id"])
      assertUnique(table, tableOf(table), stored)
      tableOf(table).set(stored.id, stored)

      return { ...stored }
    },

    update({
      table,
      where,
      values
    }: {
      table: AuthTable
      where: Record<string, unknown>
      values: object
    }) {
      const defined = Object.entries(values).filter(
        ([, value]) => value !== undefined
      )
      if (defined.length === 0) {
        throw new Error(`update on ${table} was given no values to set`)
      }

      const updated = new Map(
        find(table, where).map((row) => [
          row.id,
          { ...row, ...Object.fromEntries(defined) }
        ])
      )
      const next = new Map(
        [...tableOf(table)].map(([id, row]) => {
          const written = updated.get(id) ?? row
          return [written.id, written]
        })
      )
      if (next.size < tableOf(table).size) throw violation(table, ["id"])
      for (const row of updated.values()) assertUnique(table, next, row)
      tables.set(table, next)

      return [...updated.values()].map((row) => ({ ...row }))
    },

    delete({
      table,
      where
    }: {
      table: AuthTable
      where: Record<string, unknown>
    }) {
      const removed = find(table, where)
      for (const row of removed) tableOf(table).delete(row.id)

      return removed.map((row) => ({ ...row }))
    }
  }

  type Step = [keyof typeof apply, never]
  type Slot = { received: (Step | undefined)[]; index: number; open: boolean }
  const inTransaction = Symbol("transaction step")

  const replay = (steps: (Step | undefined)[]) => {
    const shared = tables
    tables = new Map([...shared].map(([table, rows]) => [table, new Map(rows)]))
    try {
      return [
        steps.map((step) => step && apply[step[0]](step[1])),
        tables
      ] as const
    } finally {
      tables = shared
    }
  }

  // A transaction's write waits for its commit
  const write = (kind: Step[0], input: object) => {
    const slot = (input as { [inTransaction]?: Slot })[inTransaction]
    if (!slot?.open) return apply[kind](input as never) as never

    slot.received[slot.index] = [kind, input as never]
    return replay(slot.received.slice(0, slot.index + 1))[0][
      slot.index
    ] as never
  }

  // Generic row returns need `as never`.
  const database: MemoryDatabase = {
    async select({ table, where, limit, orderBy }) {
      const [[column, direction] = ["id", "asc" as AuthDirection]] =
        Object.entries(orderBy) as [string, AuthDirection][]

      return find(table, where)
        .sort((left, right) => {
          const order = compare(left[column], right[column])
          return direction === "asc" ? order : -order
        })
        .slice(0, limit)
        .map((row) => ({ ...row })) as never
    },

    async insert(input) {
      return write("insert", input)
    },

    async update(input) {
      return write("update", input)
    },

    async delete(input) {
      return write("delete", input)
    },

    rows: (table) =>
      [...tableOf(table).values()].map((row) => ({ ...row })) as never,
    users: () =>
      [...tableOf("users").values()].map((row) => ({ ...row })) as never,
    sessions: () =>
      [...tableOf("sessions").values()].map((row) => ({ ...row })) as never,
    reset: () => tables.clear()
  }
  if (options.transaction === false) return database

  database.transaction = async (writes) => {
    const received: (Step | undefined)[] = writes.map(() => undefined)
    const returned: unknown[] = []
    for (const [index, step] of writes.entries()) {
      const [kind, input] = Object.entries(step)[0] as [Step[0], object]
      const slot = { received, index, open: true }
      try {
        // Through the methods, so tests can intercept
        returned.push(
          await database[kind](
            Object.defineProperty({ ...input }, inTransaction, {
              value: slot
            }) as never
          )
        )
      } finally {
        slot.open = false
      }
    }

    const [results, next] = replay(received)
    tables = next

    return received.map((step, index) =>
      step ? results[index] : returned[index]
    ) as never
  }

  return database
}
