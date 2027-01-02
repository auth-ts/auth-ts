import {
  type Check,
  type FieldName,
  type Include,
  type InsertedField,
  type ParentField,
  relatedVerificationActions,
  type Source,
  type Step,
  type TableName
} from "./database_adapter"
import {
  type SQLNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toCamelCase
} from "./database_names"
import { defaultIds, type IdColumns, type IdStorage, isStorableId } from "./ids"
import { getIdTable, getIndexCondition, tables } from "./schema"

export interface SQLStatement {
  statement: string
  params: unknown[]
}

export interface CompiledStep extends SQLStatement {
  readResult: (rows: unknown[][]) => unknown
}

/** A part of a cleanup on SQLite: the first `size` records from the rowid `from`, or from the start. */
export interface CleanupBatch {
  size: number
  from: bigint | null
}

type AnyWhere = { or?: readonly AnyWhere[] } & { [field: string]: unknown }
type AnyAssignments = Record<string, unknown>
type AnyFind = Extract<Step, { findOne: TableName } | { findMany: TableName }>
type GetParent = (field: string) => Reference

/** SQL for a field, and how it is stored if it's the ID of a record. */
interface Reference {
  sql: string
  storage: IdStorage
}

const tableNames = new Set(tables.map(({ name }) => name))

const columns = new Map(
  tables.flatMap((table) =>
    table.columns.map((column) => [
      `${toCamelCase(table.name)}.${toCamelCase(column.name)}`,
      { ...column, idTable: getIdTable(table.name, column) }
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

function getColumnName(table: TableName, field: string): string {
  return getColumn(table, field).name
}

function getTableName(table: TableName): string {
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

// Lets the next statement of the transaction find the record, like LAST_INSERT_ROWID on SQLite.
const insertedIdSetting = "'auth_ts.inserted_id'"

const idPatterns = {
  integer: "^[1-9][0-9]{0,18}$",
  uuid: "^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$"
}

const postgresIdTypes = { integer: "BIGINT", uuid: "UUID" }

function noParent(field: string): never {
  throw new Error(`there is no parent record with the field '${field}'`)
}

// Statements only have positional parameters, so everything is added in the order it is written.
export function compileStep(
  step: Step,
  dialect: Dialect,
  ids: IdColumns = defaultIds,
  {
    previous,
    next,
    batch
  }: {
    // The steps right before and after it in the transaction. One can use what the other inserts.
    previous?: Step | undefined
    next?: Step | undefined
    // Only for a cleanup on SQLite. It then returns the rowid of each record, as an SQL literal and in
    // any order.
    batch?: CleanupBatch | undefined
  } = {}
): CompiledStep {
  const isFollowed = dialect === "postgresql" && usesInserted(next)
  const isCounted = "result" in step && step.result === "count"
  // SQLite reads a row again to return something for it.
  const returning = isCounted ? " RETURNING 1" : ""
  const params: unknown[] = []
  const { optionalFlags = [] } = step

  function getStorage(table: TableName, field: string): IdStorage {
    const { idTable } = getColumn(table, field)
    return idTable === null ? "text" : ids[idTable].storage
  }

  // `isJoined` is only for the query that has the row of `joinOptionalFlags`, not for one inside it.
  function getReference(
    table: TableName,
    alias: string,
    field: string,
    isJoined = false
  ): Reference {
    const column = getColumnName(table, field)

    if (!isOptionalFlag(table, field)) {
      return { sql: `${alias}.${column}`, storage: getStorage(table, field) }
    }

    const flag = `COALESCE(${column}, FALSE)`

    return {
      sql: isJoined
        ? flag
        : `(SELECT ${flag} FROM user AS stored${joinOptionalFlags()} WHERE stored.id = ${alias}.id)`,
      storage: "text"
    }
  }

  function isOptionalFlag(table: TableName, field: string): boolean {
    return table === "user" && optionalFlags.some((flag) => flag === field)
  }

  // SQL refuses a column that doesn't exist, so this adds a row that has them without a value. A natural
  // join makes one column of two with the same name, and the left one wins. So the name alone is what the
  // user has if the column exists, and otherwise nothing. It reads the user only once.
  function joinOptionalFlags(): string {
    const list = optionalFlags.map(
      (flag) => `CAST(NULL AS BOOLEAN) AS ${getColumnName("user", flag)}`
    )

    return ` NATURAL LEFT JOIN (SELECT ${list.join(", ")}) AS missing`
  }

  function hasOptionalFlag(table: TableName, { or = [], ...fields }: AnyWhere): boolean {
    return (
      Object.keys(fields).some((field) => isOptionalFlag(table, field)) ||
      or.some((where) => hasOptionalFlag(table, where))
    )
  }

  // One record by its conditions, as the only one in its query.
  function compileSource(
    table: TableName,
    alias: string,
    where: AnyWhere,
    getParent: GetParent
  ): string {
    const name = getTableName(table)
    const isJoined = hasOptionalFlag(table, where)

    return `FROM ${name}${alias === name ? "" : ` AS ${alias}`}${isJoined ? joinOptionalFlags() : ""} WHERE ${compileWhere(table, alias, where, getParent, isJoined)}`
  }

  // As text, because numbers in JavaScript, and in what D1 returns, are only exact up to 2^53.
  function readAsText({ sql, storage }: Reference): string {
    return storage === "text" ? sql : `CAST(${sql} AS TEXT)`
  }

  // Drivers return dates of Postgres in different ways, some without a time zone. Only for a result, so
  // that conditions and the order still use the index.
  function readSelected(table: TableName, alias: string, field: string, isJoined: boolean): string {
    const reference = getReference(table, alias, field, isJoined)

    return dialect === "postgresql" && getColumn(table, field).type === "TIME"
      ? `CAST(EXTRACT(EPOCH FROM ${reference.sql}) * 1000 AS BIGINT)`
      : readAsText(reference)
  }

  // Never changes the side with an index. `targetId` is always text, whatever it refers to.
  function convert(reference: Reference, storage: IdStorage): string {
    if (storage === "text" || storage === reference.storage) {
      return storage === "text" ? readAsText(reference) : reference.sql
    }

    // SQLite converts it by itself, and only if it's a number.
    return dialect === "sqlite"
      ? reference.sql
      : `CAST(SUBSTRING(${reference.sql} FROM '${idPatterns[storage]}') AS ${postgresIdTypes[storage]})`
  }

  function addParam(value: unknown): string {
    if (value === undefined) {
      throw new Error("a value is undefined")
    }

    params.push(toParam(value))
    return "?"
  }

  // SQLite has no booleans or dates. A date is text on Postgres, because some drivers would send it in
  // their own time zone or without its milliseconds.
  function toParam(value: unknown): unknown {
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        throw new Error("a date is invalid")
      }

      return dialect === "sqlite" ? value.getTime() : value.toISOString()
    }

    return typeof value === "boolean" && dialect === "sqlite" ? Number(value) : value
  }

  function compileValue(value: unknown, storage: IdStorage, getParent: GetParent): string {
    if (isParentField(value)) {
      return convert(getParent(value.parent), storage)
    }

    if (isInsertedField(value)) {
      return convert(compileInserted(value), storage)
    }

    if (value !== null && value !== undefined && !canEqual(value, storage)) {
      throw new Error("an ID is invalid")
    }

    return addParam(value)
  }

  // Anyone can send an ID that no record can have, and Postgres would refuse the statement.
  function canEqual(value: unknown, storage: IdStorage): boolean {
    return storage === "text" || isStorableId(value, storage)
  }

  // No value if the step before this one inserted nothing. A required column then raises an error.
  function compileInserted({ inserted: { table, field, where } }: InsertedField): Reference {
    // The connection remembers the last insert, also one from another table or transaction. On SQLite, one
    // that updates a record instead isn't told apart.
    if (
      previous === undefined ||
      !("insert" in previous) ||
      previous.insert !== table ||
      previous.onConflict !== undefined
    ) {
      throw new Error(`the step before one with inserted("${table}", ...) has to insert it`)
    }

    const name = getTableName(table)
    const { sql, storage } = getReference(table, name, field)
    const key = getReference(table, name, "id")

    const saved: Reference = {
      sql: `NULLIF(CURRENT_SETTING(${insertedIdSetting}, TRUE), '')`,
      storage: "text"
    }

    const { id } = previous.values as Record<string, unknown>
    // Only the step before could read an ID that it took from another new record.
    const isChained = dialect === "sqlite" && key.storage !== "integer" && isInsertedField(id)

    // The name rowid could be a column of the app instead. This join then finds nothing.
    const source = isChained ? `${name} NATURAL JOIN (SELECT NULL AS rowid) AS missing` : name

    const getParent: GetParent = (field) =>
      previous.from === undefined ? noParent(field) : getSourceReference(previous.from, field)

    // On SQLite, an integer ID is the rowid. The step before has any other ID.
    const isInserted =
      dialect !== "sqlite"
        ? `${key.sql} = ${convert(saved, key.storage)}`
        : isChained
          ? `${name}.rowid = LAST_INSERT_ROWID() AND CHANGES() = 1`
          : `${key.sql} = ${key.storage === "integer" ? "LAST_INSERT_ROWID()" : compileValue(id, "text", getParent)} AND CHANGES() = 1`

    const conditions =
      Object.keys(where).length < 1 ? "" : ` AND ${compileWhere(table, name, where, noParent)}`

    return { sql: `(SELECT ${sql} FROM ${source} WHERE ${isInserted}${conditions})`, storage }
  }

  function compileCondition(
    { sql: column, storage }: Reference,
    condition: unknown,
    getParent: GetParent
  ): string {
    if (condition === null) {
      return `${column} IS NULL`
    }

    if (!isOperator(condition)) {
      return canEqual(condition, storage) ? `${column} = ${addParam(condition)}` : "1 = 0"
    }

    return Object.entries(condition)
      .map(([operator, value]) => {
        if (operator === "parent" || operator === "inserted") {
          return `${column} = ${compileValue({ [operator]: value }, storage, getParent)}`
        }

        if (operator === "not") {
          return value === null || (!isOperator(value) && !canEqual(value, storage))
            ? `${column} IS NOT NULL`
            : `${column} <> ${compileValue(value, storage, getParent)}`
        }

        if (operator === "in") {
          const values = value as unknown[]
          return compileList(
            column,
            storage,
            values.filter((item) => canEqual(item, storage))
          )
        }

        if (!Object.hasOwn(comparisons, operator)) {
          throw new Error(`unknown comparison operator '${operator}'`)
        }

        return `${column} ${comparisons[operator as keyof typeof comparisons]} ${addParam(value)}`
      })
      .join(" AND ")
  }

  function compileList(column: string, storage: IdStorage, values: unknown[]): string {
    if (values.length < 1) {
      return "1 = 0"
    }

    // In capitals, because it isn't a name to convert.
    return dialect === "sqlite" &&
      values.length > maxListParams &&
      !values.some((value) => value instanceof Uint8Array)
      ? `${column} IN (SELECT ${storage === "integer" ? "CAST(value AS INTEGER)" : "value"} FROM JSON_EACH(${addParam(JSON.stringify(values.map(toParam)))}))`
      : `${column} IN (${values.map(addParam).join(", ")})`
  }

  function compileWhere(
    table: TableName,
    alias: string,
    { or, ...fields }: AnyWhere,
    getParent: GetParent,
    isJoined = false
  ): string {
    const conditions = Object.entries(fields).map(([field, condition]) =>
      compileCondition(getReference(table, alias, field, isJoined), condition, getParent)
    )

    if (or !== undefined) {
      const alternatives = or.map(
        (where) => `(${compileWhere(table, alias, where, getParent, isJoined)})`
      )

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
      `(SELECT ${result} ${compileSource(table, alias, check.where, getParent)})`

    if ("lt" in check) {
      return `${query("count(*)")} < ${addParam(check.lt)}`
    }

    return `${"missing" in check ? "NOT " : ""}EXISTS ${query("1")}`
  }

  function compileConditions(
    table: TableName,
    where: AnyWhere,
    when: readonly Check[] = [],
    getParent: GetParent,
    isJoined = false
  ): string {
    const name = getTableName(table)

    return [
      compileWhere(table, name, where, getParent, isJoined),
      ...when.map((check) => compileCheck(check, name, getParent))
    ].join(" AND ")
  }

  // Writes the record without changing it.
  function compileUnchanged(table: TableName): string {
    const column = table === "rateLimit" ? "count" : "created_at"
    return `${column} = ${getTableName(table)}.${column}`
  }

  function compileAssignments(
    table: TableName,
    set: AnyAssignments,
    getParent: GetParent
  ): string[] {
    return Object.entries(set).map(
      ([field, value]) =>
        `${getColumnName(table, field)} = ${compileAssignment(table, field, value, getParent)}`
    )
  }

  function compileAssignment(
    table: TableName,
    field: string,
    value: unknown,
    getParent: GetParent = noParent
  ): string {
    const { sql: current, storage } = getReference(table, getTableName(table), field)

    if (!isOperator(value) || isParentField(value)) {
      return compileValue(value, storage, getParent)
    }

    return "increment" in value
      ? `${current} + ${addParam(value.increment)}`
      : `CASE WHEN ${current} > ${addParam(value.max)} THEN ${current} ELSE ${addParam(value.max)} END`
  }

  function compileFind(table: TableName, input: AnyFind): CompiledStep {
    const name = getTableName(table)
    const getParent = (field: string) => getReference(table, name, field)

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

    // With several users, the name of the column alone could be from any of them.
    const [user, ...otherUsers] = selected.filter((item) => item.table === "user")

    const isJoined =
      user !== undefined &&
      otherUsers.length < 1 &&
      (user.fields.some((field) => isOptionalFlag("user", field)) ||
        (table === "user" && hasOptionalFlag("user", input.where)))

    // Some drivers return a row as an object, so every name has to be different.
    const list = selected
      .flatMap((item) =>
        item.fields.map((field) => readSelected(item.table, item.alias, field, isJoined))
      )
      .map((column, index) => `${column} AS value${index}`)

    const joins = includes.map(
      ({ table, alias, where }) =>
        ` LEFT JOIN ${getTableName(table)} AS ${alias} ON ${compileWhere(table, alias, where, getParent)}`
    )

    if (isJoined) {
      joins.push(joinOptionalFlags())
    }

    const conditions = compileConditions(table, input.where, input.when, getParent, isJoined)

    const orderBy =
      "findMany" in input && (input.orderBy ?? []).length > 0
        ? ` ORDER BY ${input.orderBy!.map(([field, direction]) => `${getParent(field).sql} ${direction.toUpperCase()}`).join(", ")}`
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
    const { insert: table, from, values, when, onConflict, conflictFields } = step
    const name = getTableName(table)
    const source = from === undefined ? null : getTableName(from.table)

    const getParent: GetParent =
      from === undefined ? noParent : (field) => getReference(from.table, source!, field)

    const names = Object.keys(values).map((field) => getColumnName(table, field))

    const list = Object.entries(values)
      .map(([field, value]) => compileValue(value, getStorage(table, field), getParent))
      .join(", ")

    const record =
      from === undefined ? null : compileSource(from.table, source!, from.where, getParent)

    const checks = (when ?? [])
      .map((check) => compileCheck(check, source ?? "", getParent))
      .join(" AND ")

    const rows =
      record !== null
        ? `SELECT ${list} ${record}${checks && ` AND ${checks}`}`
        : checks
          ? `SELECT ${list} WHERE ${checks}`
          : `VALUES (${list})`

    const conflict =
      onConflict === undefined ? "" : ` ${compileConflict(table, onConflict, conflictFields)}`

    const insert = `INSERT INTO ${name} (${names.join(", ")}) ${rows}${conflict}`

    if (step.result !== "id" && !isFollowed) {
      return insert + returning
    }

    const returningId = `RETURNING ${readAsText({ sql: "id", storage: getStorage(table, "id") })}`

    // Always one row, so that what an earlier step saved is never used for this one.
    return isFollowed
      ? `WITH inserted AS (${insert} ${returningId} AS id) SELECT inserted.id, SET_CONFIG(${insertedIdSetting}, COALESCE(inserted.id, ''), TRUE) FROM (SELECT 1) AS one LEFT JOIN inserted ON TRUE`
      : `${insert} ${returningId}`
  }

  function compileConflictTarget(
    table: TableName,
    fields: readonly string[] = [getKeyName(table)]
  ): string {
    const names = fields.map((field) => getColumnName(table, field))

    const index = tables
      .find(({ name }) => name === getTableName(table))!
      .indexes?.find(({ unique, columns }) => unique && columns.join() === names.join())

    // Has to be the condition of the index.
    const condition =
      index?.whereIn === undefined ? "" : ` WHERE ${getIndexCondition(index, (name) => name)}`

    return `(${names.join(", ")})${condition}`
  }

  function compileConflict(
    table: TableName,
    branches: readonly { where?: AnyWhere; set: AnyAssignments }[],
    fields?: readonly string[]
  ): string {
    const name = getTableName(table)
    const target = compileConflictTarget(table, fields)
    const isUnconditional = ({ where }: { where?: AnyWhere }) => where === undefined

    const compileBranch = ({ where }: { where?: AnyWhere }) =>
      compileWhere(table, name, where!, noParent)

    const changedFields = new Set(branches.flatMap(({ set }) => Object.keys(set)))

    const assignments = Array.from(changedFields, (field) => {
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
      return `ON CONFLICT ${target} DO NOTHING`
    }

    if (assignments.length < 1) {
      assignments.push(compileUnchanged(table))
    }

    const condition = branches.some(isUnconditional)
      ? ""
      : ` WHERE ${branches.map((branch) => `(${compileBranch(branch)})`).join(" OR ")}`

    return `ON CONFLICT ${target} DO UPDATE SET ${assignments.join(", ")}${condition}`
  }

  // A join would read more rows on SQLite, which copies the updated ones first.
  function compileSourceQuery({ table, where }: Source, result: string): string {
    return `(SELECT ${result} ${compileSource(table, "source", where, noParent)})`
  }

  function getSourceReference(source: Source, field: string): Reference {
    const { sql, storage } = getReference(source.table, "source", field)
    return { sql: compileSourceQuery(source, sql), storage }
  }

  function compileUpdate(
    table: TableName,
    where: AnyWhere,
    when: readonly Check[] | undefined,
    set: AnyAssignments,
    from: Source | undefined
  ): string {
    const name = getTableName(table)

    const getParent: GetParent = (field) =>
      from === undefined ? getReference(table, name, field) : getSourceReference(from, field)

    const assignments = compileAssignments(table, set, getParent)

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
    const getParent = (field: string) => getReference(table, name, field)
    const key = `${name}.${getKeyName(table)}`
    // An app can have its own column with this name. So only the key says which records to delete, and
    // others with the same value can follow.
    const rowid = `${name}._rowid_`

    // Text, because D1 takes no bigint. Without a first rowid to start from, there is no condition,
    // because any number could be the rowid of a record. The plus compares without converting text, so in
    // the same order as ORDER BY.
    const start =
      batch === undefined || batch.from === null
        ? ""
        : `${rowid} >= +CAST(${addParam(String(batch.from))} AS INTEGER) AND `

    const conditions = compileConditions(table, where, when, getParent)

    if (batch !== undefined) {
      return `DELETE FROM ${name} WHERE ${key} IN (SELECT ${key} FROM ${name} WHERE ${start}${conditions} ORDER BY ${rowid} LIMIT ${batch.size}) RETURNING QUOTE(${rowid})`
    }

    if (cascade === true) {
      const endedId = readAsText({ sql: "ended.id", storage: getStorage(table, "id") })

      // SQLite keeps the order of a CROSS JOIN, so it always looks up the related rows with the index.
      return `WITH RECURSIVE ended AS (SELECT ${name}.id FROM ${name} WHERE ${conditions} UNION SELECT ${name}.id FROM ended CROSS JOIN ${name} WHERE ${name}.target_id = ${endedId} AND ${name}.action IN (${relatedVerificationActions.map((action) => `'${action}'`).join(", ")})) DELETE FROM ${name} WHERE id IN (SELECT id FROM ended)${returning}`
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
    return {
      statement: `SELECT count(*) AS count ${compileSource(step.count, getTableName(step.count), step.where, noParent)}`,
      params,
      readResult: ([row]) => Number(row![0])
    }
  }

  if ("insert" in step) {
    return {
      statement: compileInsert(step),
      params,
      readResult: (rows) =>
        step.result === "id"
          ? (rows[0]?.[0] ?? null)
          : // What the next step needs is there even if nothing was inserted.
            readCount(isFollowed ? rows.filter(([id]) => id !== null) : rows)
    }
  }

  if ("update" in step) {
    const { update: table, where, when, set, from } = step
    const statement = compileUpdate(table, where, when, set, from)
    return { statement, params, readResult: readCount }
  }

  return { statement: compileDelete(step), params, readResult: readCount }
}

export function toDialectStatement(statement: string, dialect: Dialect, names: SQLNames): string {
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
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Uint8Array) &&
    !(value instanceof Date)
  )
}

function isParentField(value: unknown): value is ParentField {
  return isOperator(value) && "parent" in value
}

function isInsertedField(value: unknown): value is InsertedField {
  return isOperator(value) && "inserted" in value
}

// Whether the step reads the record that the step before it inserted.
function usesInserted(value: unknown): boolean {
  return (
    isInsertedField(value) ||
    (Array.isArray(value) && value.some(usesInserted)) ||
    (isOperator(value) && Object.values(value).some(usesInserted))
  )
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

  if (type === "TIME" && value !== null) {
    const date = new Date(readInteger(field, value))

    if (Number.isNaN(date.getTime())) {
      throw new Error(`the field '${field}' is not a date`)
    }

    return date
  }

  return ["INTEGER", "BIGINT"].includes(type) && value !== null ? readInteger(field, value) : value
}

// Postgres drivers return bigint columns as strings or bigints.
function readInteger(field: string, value: unknown): number {
  const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value)

  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`the field '${field}' is not a safe integer`)
  }

  return parsed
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
