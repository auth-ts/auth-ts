import {
  type Assignments,
  type Check,
  type Condition,
  type DatabaseAdapter,
  DatabaseConstraintError,
  relatedVerificationActions,
  type Step,
  type TableName
} from "../../src/database_adapter"
import { createDocumentTestDatabase, type TestDatabase } from "./databases"

type Document = Record<string, unknown>
type Documents = Map<string, Document>
type Where = Record<string, unknown> & { or?: readonly Where[] }

// Two of these can't have the same values. What has no value is left out.
export const uniqueFields: [TableName, string[]][] = [
  ["user", ["emailAddress"]],
  ["user", ["phoneNumber"]],
  ["user", ["username"]],
  ["passkey", ["webauthnCredentialId"]],
  ["oauthAccount", ["provider", "providerUserId"]],
  ["twoFactor", ["userId", "method"]],
  ["recoveryCode", ["codeHash"]]
]

// What a record has when nothing else was set.
export const defaultValues: Partial<Record<TableName, Document>> = {
  user: { twoFactorEnabled: false, passkeyOnly: false },
  verification: { identityVerified: false }
}

function checkDefined(value: unknown): void {
  if (value === undefined) {
    throw new Error("undefined in an input")
  }

  if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) {
    Object.values(value).forEach(checkDefined)
  }
}

// Keeps documents in memory, without any SQL.
export class DocumentDatabase implements DatabaseAdapter {
  private db = new Map<TableName, Documents>()

  public findOne: DatabaseAdapter["findOne"] = (table, input) =>
    this.runAlone({ findOne: table, ...input } as Step)

  public findMany: DatabaseAdapter["findMany"] = (table, input) =>
    this.runAlone({ findMany: table, ...input } as Step)

  public count: DatabaseAdapter["count"] = (table, input) =>
    this.runAlone({ count: table, ...input } as Step)

  public insert: DatabaseAdapter["insert"] = (table, input) =>
    this.runAlone({ insert: table, ...input, result: "count" } as Step)

  public update: DatabaseAdapter["update"] = (table, input) =>
    this.runAlone({ update: table, ...input, result: "count" } as Step)

  public delete: DatabaseAdapter["delete"] = (table, input) =>
    this.runAlone({ delete: table, ...input, result: "count" } as Step)

  // Nothing here waits, so no other call can run in between.
  public transaction: DatabaseAdapter["transaction"] = async (steps) => {
    checkDefined(steps)
    const before = new Map(Array.from(this.db, ([table, documents]) => [table, new Map(documents)]))

    try {
      return steps.map((step) => {
        const result = this.run(step)
        return hasResult(step) ? result : undefined
      }) as never
    } catch (error) {
      this.db = before
      throw error
    }
  }

  private async runAlone(step: Step): Promise<any> {
    const [result] = await this.transaction([step])
    return result
  }

  private getDocuments(table: TableName): Documents {
    const documents = this.db.get(table) ?? new Map<string, Document>()
    this.db.set(table, documents)
    return documents
  }

  private find(table: TableName, where: Where, parent: Document | null): Document[] {
    return [...this.getDocuments(table).values()].filter((document) =>
      matches(document, where, parent ?? document)
    )
  }

  private passes(check: Check, parent: Document): boolean {
    if ("anyOf" in check) {
      return check.anyOf.some((group) => group.every((item) => this.passes(item, parent)))
    }

    const table =
      "exists" in check ? check.exists : "missing" in check ? check.missing : check.count

    const { length } = this.find(table, check.where, parent)
    return "lt" in check ? length < check.lt : "missing" in check ? length < 1 : length > 0
  }

  private findMatching(
    table: TableName,
    where: Where,
    when: readonly Check[] = [],
    parent: Document | null = null
  ): Document[] {
    return this.find(table, where, parent).filter((document) =>
      when.every((check) => this.passes(check, parent ?? document))
    )
  }

  private save(table: TableName, document: Document): void {
    for (const [uniqueTable, fields] of uniqueFields) {
      const isTaken =
        uniqueTable === table &&
        fields.every((field) => (document[field] ?? null) !== null) &&
        this.find(table, {}, null).some(
          (other) =>
            other.id !== document.id &&
            fields.every((field) => isEqual(other[field], document[field]))
        )

      if (isTaken) {
        throw new DatabaseConstraintError(`${fields.join(" and ")} already used`)
      }
    }

    this.getDocuments(table).set(getKey(document), document)
  }

  private run(step: Step): unknown {
    if ("findOne" in step || "findMany" in step) {
      const table = "findOne" in step ? step.findOne : step.findMany
      const documents = this.findMatching(table, step.where, step.when)

      if ("findMany" in step) {
        documents.sort((a, b) => {
          for (const [field, direction] of step.orderBy ?? []) {
            const [first, second] = direction === "asc" ? [a, b] : [b, a]

            if (first[field] !== second[field]) {
              return (first[field] as string) < (second[field] as string) ? -1 : 1
            }
          }

          return 0
        })
      }

      const records = documents.map((document) => ({
        ...select(document, step.select),
        ...Object.fromEntries(
          Object.entries(step.include ?? {}).map(([name, include]) => {
            const [related] = this.find(include.table, include.where, document)
            return [name, related === undefined ? null : select(related, include.select)]
          })
        )
      }))

      return "findMany" in step ? records : (records[0] ?? null)
    }

    if ("count" in step) {
      return this.find(step.count, step.where, null).length
    }

    if ("insert" in step) {
      const { insert: table, from, values, when = [], onConflict } = step
      const parent = from === undefined ? {} : this.find(from.table, from.where, null)[0]

      if (parent === undefined || !when.every((check) => this.passes(check, parent))) {
        return 0
      }

      const document: Document = { ...defaultValues[table] }

      for (const [field, value] of Object.entries(values as Document)) {
        document[field] = isParentField(value) ? parent[value.parent] : value
      }

      const existing = this.getDocuments(table).get(getKey(document))

      if (existing === undefined) {
        this.save(table, document)
        return 1
      }

      if (onConflict === undefined) {
        throw new DatabaseConstraintError("ID already used")
      }

      const branch = onConflict.find(({ where = {} }) => matches(existing, where, existing))

      if (branch === undefined) {
        return 0
      }

      this.save(table, assign(existing, branch.set))
      return 1
    }

    if ("update" in step) {
      const { update: table, from, where, when, set } = step
      const parent = from === undefined ? null : this.find(from.table, from.where, null)[0]

      if (parent === undefined) {
        return 0
      }

      const documents = this.findMatching(table, where, when, parent)
      documents.forEach((document) => this.save(table, assign(document, set)))
      return documents.length
    }

    const documents = this.getDocuments(step.delete)
    let next = this.findMatching(step.delete, step.where, step.when)
    let count = 0

    while (next.length > 0) {
      next.forEach((document) => documents.delete(getKey(document)))
      count += next.length
      const targetId = { in: next.map(getKey) }
      const action = { in: relatedVerificationActions }
      next = step.cascade === true ? this.find("verification", { targetId, action }, null) : []
    }

    return step.cleanup === true ? 0 : count
  }
}

export function hasResult(step: Step): boolean {
  return "result" in step
    ? step.result === "count"
    : "findOne" in step || "findMany" in step || "count" in step
}

function getKey(document: Document): string {
  return (document.id ?? document.key) as string
}

function select(document: Document, fields: readonly string[]): Document {
  return Object.fromEntries(fields.map((field) => [field, document[field] ?? null]))
}

function assign(document: Document, set: Assignments<TableName>): Document {
  const changed = { ...document }

  for (const [field, value] of Object.entries(set as Document)) {
    if (isObject(value)) {
      const current = document[field] as number

      changed[field] =
        "max" in value
          ? Math.max(current, value.max as number)
          : current + (value.increment as number)
    } else {
      changed[field] = value
    }
  }

  return changed
}

function matches(document: Document, { or, ...fields }: Where, parent: Document): boolean {
  return (
    Object.entries(fields).every(([field, condition]) =>
      matchesCondition(document[field] ?? null, condition as Condition<unknown>, parent)
    ) &&
    (or === undefined || or.some((where) => matches(document, where, parent)))
  )
}

function matchesCondition(value: unknown, condition: unknown, parent: Document): boolean {
  if (condition === null || value === null) {
    return condition === null && value === null
  }

  const getValue = (item: unknown) => (isParentField(item) ? parent[item.parent] : item) ?? null

  if (!isObject(condition)) {
    return isEqual(value, condition)
  }

  if ("parent" in condition && !isEqual(value, getValue(condition))) {
    return false
  }

  if ("not" in condition) {
    const other = getValue(condition.not)

    if (other === null ? condition.not !== null : isEqual(value, other)) {
      return false
    }
  }

  if ("in" in condition && !(condition.in as unknown[]).some((item) => isEqual(value, item))) {
    return false
  }

  const number = value as number
  const { lt, lte, gt, gte } = condition as Record<string, number | undefined>

  return (
    (lt === undefined || number < lt) &&
    (lte === undefined || number <= lte) &&
    (gt === undefined || number > gt) &&
    (gte === undefined || number >= gte)
  )
}

function isEqual(a: unknown, b: unknown): boolean {
  return a instanceof Uint8Array && b instanceof Uint8Array ? Buffer.compare(a, b) === 0 : a === b
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !(value instanceof Uint8Array)
}

export function isParentField(value: unknown): value is { parent: string } {
  return isObject(value) && "parent" in value
}

export const createDocumentDatabase = async (): Promise<TestDatabase> =>
  createDocumentTestDatabase(new DocumentDatabase(), async () => {})
