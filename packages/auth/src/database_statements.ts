import {
  type Check,
  type FieldName,
  type Include,
  type ParentField,
  relatedVerificationActions,
  type Source,
  type Step,
  type TableName
} from "./database_adapter"
import {
  type AuthDatabaseNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toCamelCase
} from "./database_names"
import { tables } from "./schema"

export interface DatabaseStatement {
  statement: string
  params: unknown[]
}

export interface CompiledStep extends DatabaseStatement {
  readResult: (rows: unknown[][]) => unknown
}

type AnyWhere = { or?: readonly AnyWhere[] } & { [field: string]: unknown }
type AnyAssignments = Record<string, unknown>
type AnyFind = Extract<Step, { findOne: TableName } | { findMany: TableName }>
type GetParent = (field: string) => string

const tableNames = new Set(tables.map(({ name }) => name))

const columns = new Map(
  tables.flatMap((table) =>
    table.columns.map((column) => [
      `${toCamelCase(table.name)}.${toCamelCase(column.name)}`,
      column
    ])
  )
)

function getColumn(table: TableName, field: string) {
  const column = columns.get(`${table}.${field}`)

  if (column === undefined) {
    throw new Error(`the table '${table}' has no field '${field}'`)
  }

  return column
}

export function getColumnName(table: TableName, field: string): string {
  return getColumn(table, field).name
}

export function getTableName(table: TableName): string {
  return toSnakeCase(table)
}

function toSnakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

function getKeyName(table: TableName): string {
  return table === "rateLimit" ? "key" : "id"
}

// Cloudflare D1 allows 100 parameters in a statement, which can have two lists.
const maxListParams = 30
const comparisons = { lt: "<", lte: "<=", gt: ">", gte: ">=" }

function noParent(field: string): string {
  throw new Error(`there is no parent record with the field '${field}'`)
}

// Statements only have positional parameters, so everything is added in the order it is written.
export function compileStep(step: Step, dialect: Dialect): CompiledStep {
  const isCounted = "result" in step && step.result === "count"
  // SQLite reads a row again to return something for it.
  const returning = isCounted ? " RETURNING 1" : ""
  const params: unknown[] = []

  function addParam(value: unknown): string {
    if (value === undefined) {
      throw new Error("a value is undefined")
    }

    // Only Postgres has booleans.
    params.push(typeof value === "boolean" && dialect === "sqlite" ? Number(value) : value)
    return "?"
  }

  function compileValue(value: unknown, getParent: GetParent): string {
    return isParentField(value) ? getParent(value.parent) : addParam(value)
  }

  function compileCondition(column: string, condition: unknown, getParent: GetParent): string {
    if (condition === null) {
      return `${column} IS NULL`
    }

    if (!isOperator(condition)) {
      return `${column} = ${addParam(condition)}`
    }

    return Object.entries(condition)
      .map(([operator, value]) => {
        if (operator === "parent") {
          return `${column} = ${getParent(value as string)}`
        }

        if (operator === "not") {
          return value === null
            ? `${column} IS NOT NULL`
            : `${column} <> ${compileValue(value, getParent)}`
        }

        if (operator === "in") {
          return compileList(column, value as unknown[])
        }

        if (!Object.hasOwn(comparisons, operator)) {
          throw new Error(`unknown comparison operator '${operator}'`)
        }

        return `${column} ${comparisons[operator as keyof typeof comparisons]} ${addParam(value)}`
      })
      .join(" AND ")
  }

  function compileList(column: string, values: unknown[]): string {
    if (values.length < 1) {
      return "1 = 0"
    }

    // In capitals, because it isn't a name to convert.
    return dialect === "sqlite" &&
      values.length > maxListParams &&
      !values.some((value) => value instanceof Uint8Array)
      ? `${column} IN (SELECT value FROM JSON_EACH(${addParam(JSON.stringify(values))}))`
      : `${column} IN (${values.map(addParam).join(", ")})`
  }

  function compileWhere(
    table: TableName,
    alias: string,
    { or, ...fields }: AnyWhere,
    getParent: GetParent
  ): string {
    const conditions = Object.entries(fields).map(([field, condition]) =>
      compileCondition(`${alias}.${getColumnName(table, field)}`, condition, getParent)
    )

    if (or !== undefined) {
      const alternatives = or.map((where) => `(${compileWhere(table, alias, where, getParent)})`)
      conditions.push(alternatives.length < 1 ? "1 = 0" : `(${alternatives.join(" OR ")})`)
    }

    return conditions.length < 1 ? "1 = 1" : conditions.join(" AND ")
  }

  function compileCheck(check: Check, parentTable: string, getParent: GetParent): string {
    if ("anyOf" in check) {
      const groups = check.anyOf.map(
        (group) =>
          `(${group.map((item) => compileCheck(item, parentTable, getParent)).join(" AND ") || "1 = 1"})`
      )

      return groups.length < 1 ? "1 = 0" : `(${groups.join(" OR ")})`
    }

    const table =
      "exists" in check ? check.exists : "missing" in check ? check.missing : check.count

    const name = getTableName(table)
    const alias = name === parentTable ? "related" : name

    const query = (result: string) =>
      `(SELECT ${result} FROM ${name}${alias === name ? "" : ` AS ${alias}`} WHERE ${compileWhere(table, alias, check.where, getParent)})`

    if ("lt" in check) {
      return `${query("count(*)")} < ${addParam(check.lt)}`
    }

    return `${"missing" in check ? "NOT " : ""}EXISTS ${query("1")}`
  }

  function compileConditions(
    table: TableName,
    where: AnyWhere,
    when: readonly Check[] = [],
    getParent: GetParent
  ): string {
    const name = getTableName(table)

    return [
      compileWhere(table, name, where, getParent),
      ...when.map((check) => compileCheck(check, name, getParent))
    ].join(" AND ")
  }

  // Writes the record without changing it.
  function compileUnchanged(table: TableName): string {
    const column = table === "rateLimit" ? "count" : "created_at"
    return `${column} = ${getTableName(table)}.${column}`
  }

  function compileAssignments(table: TableName, set: AnyAssignments): string[] {
    return Object.entries(set).map(
      ([field, value]) =>
        `${getColumnName(table, field)} = ${compileAssignment(table, field, value)}`
    )
  }

  function compileAssignment(table: TableName, field: string, value: unknown): string {
    const current = `${getTableName(table)}.${getColumnName(table, field)}`

    if (!isOperator(value)) {
      return addParam(value)
    }

    return "increment" in value
      ? `${current} + ${addParam(value.increment)}`
      : `CASE WHEN ${current} > ${addParam(value.max)} THEN ${current} ELSE ${addParam(value.max)} END`
  }

  function compileFind(table: TableName, input: AnyFind): CompiledStep {
    const name = getTableName(table)
    const getParent = (field: string) => `${name}.${getColumnName(table, field)}`

    const includes = Object.entries((input.include ?? {}) as Include).map(
      ([key, include], index) => ({ ...include, key, alias: `included${index}` })
    )

    for (const { key } of includes) {
      if ((input.select as readonly string[]).includes(key)) {
        throw new Error(`'${key}' is both a selected field and a related record`)
      }
    }

    const selected = [
      { table, alias: name, fields: input.select as readonly string[] },
      // The key comes first, and shows whether there is a record.
      ...includes.map(({ table, alias, select }) => ({
        table,
        alias,
        fields: [getKeyName(table), ...select]
      }))
    ]

    // Some drivers return a row as an object, so every name has to be different.
    const list = selected
      .flatMap((item) =>
        item.fields.map((field) => `${item.alias}.${getColumnName(item.table, field)}`)
      )
      .map((column, index) => `${column} AS value${index}`)

    const joins = includes.map(
      ({ table, alias, where }) =>
        ` LEFT JOIN ${getTableName(table)} AS ${alias} ON ${compileWhere(table, alias, where, getParent)}`
    )

    const conditions = compileConditions(table, input.where, input.when, getParent)

    const orderBy =
      "findMany" in input && (input.orderBy ?? []).length > 0
        ? ` ORDER BY ${input.orderBy!.map(([field, direction]) => `${getParent(field)} ${direction.toUpperCase()}`).join(", ")}`
        : ""

    const readRecord = (row: unknown[]) => {
      let index = 0

      const readFields = (table: TableName, fields: readonly string[]) =>
        Object.fromEntries(fields.map((field) => [field, readValue(table, field, row[index++])]))

      const record: Record<string, unknown> = readFields(table, input.select)

      for (const { key, table, select } of includes) {
        const isMissing = row[index++] === null
        const related = readFields(table, select)
        record[key] = isMissing ? null : related
      }

      return record
    }

    return {
      statement: `SELECT ${list.join(", ") || "1"} FROM ${name}${joins.join("")} WHERE ${conditions}${orderBy}${"findOne" in input ? " LIMIT 1" : ""}`,
      params,
      readResult: (rows) =>
        "findMany" in input
          ? rows.map(readRecord)
          : rows[0] === undefined
            ? null
            : readRecord(rows[0])
    }
  }

  function compileInsert(step: Extract<Step, { insert: TableName }>): string {
    const { insert: table, from, values, when, onConflict } = step
    const name = getTableName(table)
    const source = from === undefined ? null : getTableName(from.table)

    const getParent: GetParent =
      from === undefined ? noParent : (field) => `${source}.${getColumnName(from.table, field)}`

    const names = Object.keys(values).map((field) => getColumnName(table, field))

    const list = Object.values(values)
      .map((value) => compileValue(value, getParent))
      .join(", ")

    const conditions = [
      ...(from === undefined ? [] : [compileWhere(from.table, source!, from.where, getParent)]),
      ...(when ?? []).map((check) => compileCheck(check, source ?? "", getParent))
    ]

    const rows =
      conditions.length < 1
        ? `VALUES (${list})`
        : `SELECT ${list}${source === null ? "" : ` FROM ${source}`} WHERE ${conditions.join(" AND ")}`

    const conflict = onConflict === undefined ? "" : ` ${compileConflict(table, onConflict)}`
    return `INSERT INTO ${name} (${names.join(", ")}) ${rows}${conflict}${returning}`
  }

  function compileConflict(
    table: TableName,
    branches: readonly { where?: AnyWhere; set: AnyAssignments }[]
  ): string {
    const name = getTableName(table)
    const key = getKeyName(table)
    const isUnconditional = ({ where }: { where?: AnyWhere }) => where === undefined

    const compileBranch = ({ where }: { where?: AnyWhere }) =>
      compileWhere(table, name, where!, noParent)

    const fields = new Set(branches.flatMap(({ set }) => Object.keys(set)))

    const assignments = Array.from(fields, (field) => {
      const values = branches.map(({ set }) => (set as Record<string, unknown>)[field])
      const column = getColumnName(table, field)

      // The conflict's own condition already makes sure that one of them applies.
      if (values.every((value) => value === values[0] && !isOperator(value))) {
        return `${column} = ${addParam(values[0])}`
      }

      const cases = branches.map((branch, index) => {
        const condition = isUnconditional(branch) ? "1 = 1" : compileBranch(branch)
        const value = values[index]
        return `WHEN ${condition} THEN ${value === undefined ? `${name}.${column}` : compileAssignment(table, field, value)}`
      })

      return `${column} = CASE ${cases.join(" ")} ELSE ${name}.${column} END`
    })

    if (branches.length < 1) {
      return `ON CONFLICT (${key}) DO NOTHING`
    }

    if (assignments.length < 1) {
      assignments.push(compileUnchanged(table))
    }

    const condition = branches.some(isUnconditional)
      ? ""
      : ` WHERE ${branches.map((branch) => `(${compileBranch(branch)})`).join(" OR ")}`

    return `ON CONFLICT (${key}) DO UPDATE SET ${assignments.join(", ")}${condition}`
  }

  // A join would read more rows on SQLite, which copies the updated ones first.
  function compileSourceQuery({ table, where }: Source, result: string): string {
    return `(SELECT ${result} FROM ${getTableName(table)} AS source WHERE ${compileWhere(table, "source", where, noParent)})`
  }

  function compileUpdate(
    table: TableName,
    where: AnyWhere,
    when: readonly Check[] | undefined,
    set: AnyAssignments,
    from: Source | undefined
  ): string {
    const name = getTableName(table)

    const getParent: GetParent =
      from === undefined
        ? (field) => `${name}.${getColumnName(table, field)}`
        : (field) => compileSourceQuery(from, `source.${getColumnName(from.table, field)}`)

    const assignments = compileAssignments(table, set)

    if (assignments.length < 1) {
      assignments.push(compileUnchanged(table))
    }

    const conditions = compileConditions(table, where, when, getParent)

    // A field that has to equal one of its fields already needs the record.
    const source =
      from === undefined || Object.values(where).some(isParentField)
        ? ""
        : ` AND EXISTS ${compileSourceQuery(from, "1")}`

    return `UPDATE ${name} SET ${assignments.join(", ")} WHERE ${conditions}${source}${returning}`
  }

  function compileDelete(step: Extract<Step, { delete: TableName }>): string {
    const { delete: table, where, when, cascade, cleanup } = step
    const name = getTableName(table)
    const getParent = (field: string) => `${name}.${getColumnName(table, field)}`
    const conditions = compileConditions(table, where, when, getParent)

    if (cascade === true) {
      // SQLite keeps the order of a CROSS JOIN, so it always looks up the related rows with the index.
      return `WITH RECURSIVE ended AS (SELECT ${name}.id FROM ${name} WHERE ${conditions} UNION SELECT ${name}.id FROM ended CROSS JOIN ${name} WHERE ${name}.target_id = ended.id AND ${name}.action IN (${relatedVerificationActions.map((action) => `'${action}'`).join(", ")})) DELETE FROM ${name} WHERE id IN (SELECT id FROM ended)${returning}`
    }

    if (cleanup === true && dialect === "postgresql") {
      const key = getKeyName(table)
      return `DELETE FROM ${name} WHERE ${key} IN (SELECT ${name}.${key} FROM ${name} WHERE ${conditions} FOR UPDATE SKIP LOCKED)`
    }

    return `DELETE FROM ${name} WHERE ${conditions}${cleanup === true ? "" : returning}`
  }

  const readCount = (rows: unknown[][]) => (isCounted ? rows.length : undefined)

  if ("findOne" in step) {
    return compileFind(step.findOne, step)
  }

  if ("findMany" in step) {
    return compileFind(step.findMany, step)
  }

  if ("count" in step) {
    const conditions = compileConditions(step.count, step.where, [], noParent)

    return {
      statement: `SELECT count(*) AS count FROM ${getTableName(step.count)} WHERE ${conditions}`,
      params,
      readResult: ([row]) => Number(row![0])
    }
  }

  if ("insert" in step) {
    return { statement: compileInsert(step), params, readResult: readCount }
  }

  if ("update" in step) {
    const { update: table, where, when, set, from } = step
    const statement = compileUpdate(table, where, when, set, from)
    return { statement, params, readResult: readCount }
  }

  return { statement: compileDelete(step), params, readResult: readCount }
}

export function toDialectStatement(
  statement: string,
  dialect: Dialect,
  names: AuthDatabaseNames
): string {
  let paramCount = 0
  return statement.replace(/'[^']*'|\?|\b[a-z][a-z_]*\b/g, (match) => {
    if (match.startsWith("'")) {
      return match
    }

    if (match === "?") {
      paramCount++
      return dialect === "postgresql" ? `$${paramCount}` : match
    }

    return quoteName(
      tableNames.has(match) ? renameTable(match, names) : renameColumn(match, names),
      dialect
    )
  })
}

function isOperator(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !(value instanceof Uint8Array)
}

function isParentField(value: unknown): value is ParentField {
  return isOperator(value) && "parent" in value
}

function readValue<K extends TableName>(table: K, field: FieldName<K> | string, value: unknown) {
  const { type } = getColumn(table, field)

  if (type === "BOOLEAN") {
    return readBoolean(field, value)
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value)
  }

  // Cloudflare D1 returns bytes as an array of numbers.
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[])
  }

  // Postgres drivers return bigint columns as strings or bigints.
  if (
    (typeof value === "string" || typeof value === "bigint") &&
    ["INTEGER", "TIME"].includes(type)
  ) {
    if (typeof value === "string" && value.trim() === "") {
      throw new Error(`the field '${field}' is not a safe integer`)
    }

    const parsed = Number(value)

    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`the field '${field}' is not a safe integer`)
    }

    return parsed
  }

  return value
}

// Anything unexpected has to be an error. Taken for false, it could turn off a second step.
function readBoolean(field: string, value: unknown): boolean | null {
  switch (value) {
    case null:
      return null
    case true:
    case 1:
    case 1n:
      return true
    case false:
    case 0:
    case 0n:
      return false
    default:
      throw new Error(`the field '${field}' is not a boolean`)
  }
}
