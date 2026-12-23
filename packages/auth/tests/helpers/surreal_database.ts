import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import { createServer } from "node:net"
import type { AddressInfo } from "node:net"
import {
  type Check,
  type DatabaseAdapter,
  DatabaseConstraintError,
  relatedVerificationActions,
  type Step,
  type TableName
} from "../../src/database_adapter"
import { toCamelCase } from "../../src/database_names"
import { tables } from "../../src/schema"
import { createDocumentTestDatabase, type TestDatabase } from "./databases"
import { defaultValues, isObject, isParentField, uniqueFields } from "./document_database"

type Where = Record<string, unknown> & { or?: readonly Where[] }
type Row = Record<string, unknown>

// Tests replace the global one.
const { fetch } = globalThis

const tableNames: TableName[] = [
  "user",
  "session",
  "verification",
  "passkey",
  "oauthAccount",
  "twoFactor",
  "recoveryCode",
  "rateLimit"
]

export const hasSurreal: boolean = spawnSync("surreal", ["version"]).status === 0

export interface SurrealServer {
  url: string
  process: ChildProcess
}

export async function startSurreal(): Promise<SurrealServer> {
  const port = await new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })

  const address = `127.0.0.1:${port}`
  const options = ["--log", "none", "--no-banner", "--unauthenticated", "--bind", address]
  const process = spawn("surreal", ["start", ...options, "memory"], { stdio: "ignore" })
  const url = `http://${address}`

  for (let attempt = 0; attempt < 200; attempt++) {
    const response = await fetch(`${url}/health`).catch(() => null)

    if (response?.ok) {
      return { url, process }
    }

    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  process.kill()
  throw new Error("SurrealDB didn't start")
}

// SurrealDB has its own IDs, so the ID of a record is a unique field here. A field without a value
// isn't stored. Bytes are text, because this sends JSON.
const getFieldName = (field: string) => (field === "id" ? "uid" : field)

function encode(value: unknown): unknown {
  return value instanceof Uint8Array ? `bytes:${Buffer.from(value).toString("hex")}` : value
}

const byteFields = new Set(
  tables.flatMap((table) =>
    table.columns
      .filter(({ type }) => type === "BLOB")
      .map((column) => `${toCamelCase(table.name)}.${toCamelCase(column.name)}`)
  )
)

function decode(table: TableName, field: string, value: unknown): unknown {
  return typeof value === "string" && byteFields.has(`${table}.${field}`)
    ? new Uint8Array(Buffer.from(value.slice(6), "hex"))
    : (value ?? null)
}

const comparisons = { lt: "<", lte: "<=", gt: ">", gte: ">=" }
type Compile = (text: string) => string

function compileStep(step: Step, index: number, addParam: (value: unknown) => string): string {
  const toValue = (value: unknown, parent: string) =>
    isParentField(value) ? `${parent}.${getFieldName(value.parent)}` : addParam(encode(value))

  function compileWhere({ or, ...fields }: Where, parent: string): string {
    const conditions = Object.entries(fields).map(([field, condition]) => {
      const name = getFieldName(field)
      const withValue: Compile = (text) => `(${name} != NONE AND ${text})`

      if (condition === null) {
        return `${name} = NONE`
      }

      if (!isObject(condition) || isParentField(condition)) {
        return withValue(`${name} = ${toValue(condition, parent)}`)
      }

      const operators = Object.entries(condition).map(([operator, value]) => {
        if (operator === "not") {
          const other = toValue(value, parent)
          return value === null ? "true" : `${other} != NONE AND ${name} != ${other}`
        }

        return operator === "in"
          ? `${name} IN ${addParam((value as unknown[]).map(encode))}`
          : `${name} ${comparisons[operator as keyof typeof comparisons]} ${addParam(value)}`
      })

      return withValue(operators.join(" AND "))
    })

    if (or !== undefined) {
      conditions.push(
        `(${or.map((where) => `(${compileWhere(where, parent)})`).join(" OR ") || "false"})`
      )
    }

    return conditions.join(" AND ") || "true"
  }

  function compileCheck(check: Check, parent: string): string {
    if ("anyOf" in check) {
      const groups = check.anyOf.map((group) => `(${compileChecks(group, parent)})`)
      return `(${groups.join(" OR ") || "false"})`
    }

    const table =
      "exists" in check ? check.exists : "missing" in check ? check.missing : check.count

    const count = `array::len((SELECT uid FROM ${table} WHERE ${compileWhere(check.where, parent)}))`

    return "lt" in check
      ? `${count} < ${addParam(check.lt)}`
      : `${count} ${"missing" in check ? "=" : ">"} 0`
  }

  const compileChecks = (checks: readonly Check[], parent: string) =>
    checks.map((check) => compileCheck(check, parent)).join(" AND ") || "true"

  // A subquery reads the record around it as $parent.
  const compileConditions = (where: Where, when: readonly Check[] = [], parent = "$parent") =>
    `${compileWhere(where, parent === "$parent" ? "$this" : parent)} AND ${compileChecks(when, parent)}`

  function compileSet(set: Row): string {
    return Object.entries(set)
      .map(([field, value]) => {
        const name = getFieldName(field)

        if (!isObject(value)) {
          return `${name} = ${value === null ? "NONE" : addParam(encode(value))}`
        }

        return "max" in value
          ? `${name} = math::max([${name}, ${addParam(value.max)}])`
          : `${name} = ${name} + ${addParam(value.increment)}`
      })
      .join(", ")
  }

  // An unchanged record wouldn't be written at all.
  const touch = "written = rand::ulid()"

  const selectFields = (fields: readonly string[]) =>
    fields.map((field) => `${getFieldName(field)} AS ${field}`).join(", ")

  if ("findOne" in step || "findMany" in step) {
    const table = "findOne" in step ? step.findOne : step.findMany

    const includes = Object.entries(step.include ?? {}).map(
      ([name, include]) =>
        `(SELECT ${selectFields([include.table === "rateLimit" ? "key" : "id", ...include.select])} FROM ${include.table} WHERE ${compileWhere(include.where, "$parent")})[0] AS ${name}`
    )

    const order = ("findMany" in step ? (step.orderBy ?? []) : []).map(
      ([field, direction], position) => ({
        selected: `${getFieldName(field)} AS order${position}`,
        by: `order${position} ${direction}`
      })
    )

    const fields = [
      selectFields(step.select) || "uid",
      ...includes,
      ...order.map((item) => item.selected)
    ]

    const orderBy = order.length < 1 ? "" : ` ORDER BY ${order.map((item) => item.by).join(", ")}`

    return `LET $result${index} = (SELECT ${fields.join(", ")} FROM ${table} WHERE ${compileConditions(step.where, step.when)}${orderBy});`
  }

  if ("count" in step) {
    return `LET $result${index} = array::len((SELECT uid FROM ${step.count} WHERE ${compileWhere(step.where, "$this")}));`
  }

  if ("insert" in step) {
    const { insert: table, from, values, when, onConflict } = step
    const source = `$source${index}`
    const existing = `$existing${index}`
    const key = table === "rateLimit" ? "key" : "id"
    const all = { ...defaultValues[table], ...(values as Row) }

    const list = Object.entries(all)
      .filter(([, value]) => value !== null)
      .map(([field, value]) => `${getFieldName(field)} = ${toValue(value, source)}`)

    const create = `{ CREATE ${table} SET ${list.join(", ")} RETURN NONE; 1 }`

    const branches = (onConflict ?? []).map(
      ({ where = {}, set }) =>
        `IF array::len((SELECT uid FROM ${existing} WHERE ${compileWhere(where, "$this")})) > 0 { UPDATE ${existing}.rid SET ${compileSet(set as Row)}, ${touch} RETURN NONE; 1 }`
    )

    const conflict =
      onConflict === undefined
        ? create
        : `IF ${existing} = NONE ${create} ELSE ${[...branches, "{ 0 }"].join(" ELSE ")}`

    return [
      `LET ${source} = ${from === undefined ? "{}" : `(SELECT * FROM ${from.table} WHERE ${compileWhere(from.where, "$this")})[0]`};`,
      `LET ${existing} = (SELECT *, id AS rid FROM ${table} WHERE ${getFieldName(key)} = ${toValue(all[key], source)})[0];`,
      `LET $result${index} = IF ${source} != NONE AND ${compileChecks(when ?? [], source)} { ${conflict} } ELSE { 0 };`
    ].join("\n")
  }

  if ("update" in step) {
    const { update: table, from, where, when, set } = step
    const source = `$source${index}`
    const set_ = [compileSet(set as Row), touch].filter(Boolean).join(", ")

    if (from === undefined) {
      return `LET $result${index} = array::len((UPDATE ${table} SET ${set_} WHERE ${compileConditions(where, when)} RETURN VALUE uid));`
    }

    return `LET ${source} = (SELECT * FROM ${from.table} WHERE ${compileWhere(from.where, "$this")})[0];
LET $result${index} = IF ${source} = NONE { 0 } ELSE { array::len((UPDATE ${table} SET ${set_} WHERE ${compileConditions(where, when, source)} RETURN VALUE uid)) };`
  }

  if ("delete" in step) {
    const { delete: table, where, when, cascade, cleanup } = step
    const key = table === "rateLimit" ? "key" : "uid"

    const lines = [
      `LET $ended${index}_0 = (SELECT VALUE ${key} FROM ${table} WHERE ${compileConditions(where, when)});`
    ]

    // A change has an identity check, which has codes.
    const depth = cascade === true ? 3 : 0
    const actions = depth > 0 ? addParam(relatedVerificationActions) : ""

    for (let level = 1; level <= depth; level++) {
      lines.push(
        `LET $ended${index}_${level} = (SELECT VALUE uid FROM verification WHERE targetId IN $ended${index}_${level - 1} AND action IN ${actions});`
      )
    }

    for (let level = 0; level <= depth; level++) {
      lines.push(`DELETE ${table} WHERE ${key} IN $ended${index}_${level};`)
    }

    const counts = Array.from(
      { length: depth + 1 },
      (_, level) => `array::len($ended${index}_${level})`
    )

    return [...lines, `LET $result${index} = ${cleanup === true ? "0" : counts.join(" + ")};`].join(
      "\n"
    )
  }

  const { increment: table, where, when, field, by, set } = step
  const assignments = compileSet({ ...set, [field]: { increment: by } })
  return `LET $result${index} = (UPDATE ${table} SET ${assignments} WHERE ${compileConditions(where, when)} RETURN VALUE ${field})[0];`
}

function readResult(step: Step, result: any): unknown {
  if (!("findOne" in step || "findMany" in step)) {
    return result ?? null
  }

  const readFields = (table: TableName, row: Row, fields: readonly string[]) =>
    Object.fromEntries(fields.map((field) => [field, decode(table, field, row[field])]))

  const table = "findOne" in step ? step.findOne : step.findMany

  const records = (result as Row[]).map((row) => ({
    ...readFields(table, row, step.select),
    ...Object.fromEntries(
      Object.entries(step.include ?? {}).map(([name, include]) => [
        name,
        (row[name] ?? null) === null
          ? null
          : readFields(include.table, row[name] as Row, include.select)
      ])
    )
  }))

  return "findMany" in step ? records : (records[0] ?? null)
}

export class SurrealDatabase implements DatabaseAdapter {
  private url: string
  private name: string

  constructor(url: string, name: string) {
    this.url = url
    this.name = name
  }

  public findOne: DatabaseAdapter["findOne"] = (table, input) =>
    this.run({ findOne: table, ...input } as Step)

  public findMany: DatabaseAdapter["findMany"] = (table, input) =>
    this.run({ findMany: table, ...input } as Step)

  public count: DatabaseAdapter["count"] = (table, input) =>
    this.run({ count: table, ...input } as Step)

  public insert: DatabaseAdapter["insert"] = (table, input) =>
    this.run({ insert: table, ...input } as Step)

  public update: DatabaseAdapter["update"] = (table, input) =>
    this.run({ update: table, ...input } as Step)

  public delete: DatabaseAdapter["delete"] = (table, input) =>
    this.run({ delete: table, ...input } as Step)

  public increment: DatabaseAdapter["increment"] = (table, input) =>
    this.run({ increment: table, ...input } as Step)

  public transaction: DatabaseAdapter["transaction"] = async (steps) => {
    const params: Record<string, unknown> = {}

    const addParam = (value: unknown) => {
      const name = `p${Object.keys(params).length}`
      params[name] = value
      return `$${name}`
    }

    const statements = steps.map((step, index) => compileStep(step, index, addParam))
    const results = steps.map((_, index) => `$result${index}`).join(", ")

    const text = `BEGIN;\n${statements.join("\n")}\nRETURN { results: [${results}] };\nCOMMIT;`

    // Two transactions that write the same record can't both be saved.
    for (let attempt = 0; ; attempt++) {
      const responses = await this.query(text, params)
      const errors = responses.filter(({ status }) => status !== "OK")

      if (errors.length < 1) {
        const { result } = responses.find(({ result }) => isObject(result) && "results" in result)!
        const values = (result as { results: unknown[] }).results
        return steps.map((step, index) => readResult(step, values[index])) as never
      }

      const message = errors.map(({ result }) => String(result)).join("\n")

      if (/already contains/.test(message)) {
        throw new DatabaseConstraintError(message)
      }

      if (attempt === 50 || !/conflict/i.test(message)) {
        throw new Error(message)
      }

      await new Promise((resolve) => setTimeout(resolve, Math.random() * 10))
    }
  }

  public async setUp(): Promise<void> {
    await this.query(
      [
        `DEFINE NAMESPACE IF NOT EXISTS test; USE NS test; DEFINE DATABASE ${this.name}; USE DB ${this.name}`,
        ...tableNames.map((table) => `DEFINE TABLE ${table} SCHEMALESS`),
        ...tableNames.map(
          (table) =>
            `DEFINE INDEX ${table}_key ON ${table} FIELDS ${table === "rateLimit" ? "key" : "uid"} UNIQUE`
        ),
        ...uniqueFields.map(
          ([table, fields]) =>
            `DEFINE INDEX ${table}_${fields.join("_")} ON ${table} FIELDS ${fields.join(", ")} UNIQUE`
        ),
        "DEFINE INDEX verification_targetId ON verification FIELDS targetId"
      ].join(";\n")
    )
  }

  private async run(step: Step): Promise<any> {
    const [result] = await this.transaction([step])
    return result
  }

  private async query(
    text: string,
    params: Record<string, unknown> = {}
  ): Promise<{ status: string; result: unknown }[]> {
    const response = await fetch(`${this.url}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Surreal-NS": "test",
        "Surreal-DB": this.name
      },
      body: JSON.stringify({ id: 1, method: "query", params: [text, params] })
    })

    const { result, error } = (await response.json()) as { result: any; error?: unknown }

    if (error !== undefined) {
      throw new Error(`${JSON.stringify(error)}\n${text}`)
    }

    return result
  }
}

let databaseCount = 0

export async function createSurrealDatabase({ url }: SurrealServer): Promise<TestDatabase> {
  const database = new SurrealDatabase(url, `test${databaseCount++}`)
  await database.setUp()
  return createDocumentTestDatabase(database, async () => {})
}
