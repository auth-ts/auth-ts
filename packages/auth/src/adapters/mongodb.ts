import {
  Binary,
  type BSONSerializeOptions,
  type ClientSession,
  type Collection,
  type Db,
  type Document,
  type MongoClient,
  MongoServerError,
  ObjectId,
  type TransactionOptions
} from "mongodb"
import {
  type Check,
  type DatabaseAdapter,
  DatabaseConstraintError,
  type Include,
  type ParentField,
  relatedVerificationActions,
  type Source,
  type Step,
  type StepResults,
  type TableName,
  userFlags
} from "../database_adapter"
import { toCamelCase } from "../database_names"
import {
  hasDerivedCodeIds,
  type IdColumns,
  type IdOption,
  type IdStrategy,
  idTables,
  resolveIds
} from "../ids"
import { checkAdapterSettings, checkMethods } from "../option_checks"
import { tables } from "../schema"

export type { DatabaseAdapter } from "../database_adapter"

type Where = { or?: readonly Where[] } & { [field: string]: unknown }
type InsertStep = Extract<Step, { insert: TableName }>
type UpdateStep = Extract<Step, { update: TableName }>
type DeleteStep = Extract<Step, { delete: TableName }>
type FindStep = Extract<Step, { findOne: TableName } | { findMany: TableName }>

/** Either a record that was already read, or a path to it in an aggregation. */
type Parent = { table: TableName } & ({ record: Document } | { path: string })

const defaultValues: Document = Object.fromEntries(
  tables.map(({ name, columns }) => [
    toCamelCase(name),
    Object.fromEntries(
      columns
        .filter((column) => column.default !== undefined)
        .map((column) => [toCamelCase(column.name), column.default])
    )
  ])
)

const requiredFields = Object.fromEntries(
  tables.map(({ name, columns }) => [
    toCamelCase(name),
    columns.filter((column) => column.notNull).map((column) => toCamelCase(column.name))
  ])
) as Record<TableName, string[]>

const dateFields = Object.fromEntries(
  tables.map(({ name, columns }) => [
    toCamelCase(name),
    columns.filter((column) => column.type === "TIME").map((column) => toCamelCase(column.name))
  ])
) as Record<TableName, string[]>

const references = tables.flatMap(({ name, columns }) =>
  columns
    .filter((column) => column.references !== undefined)
    .map((column) => ({
      table: toCamelCase(name) as TableName,
      field: toCamelCase(column.name),
      target: column.references as TableName
    }))
)

const transactionOptions: TransactionOptions = {
  readPreference: "primary",
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" }
}

// The client can have others, for the app's own queries.
const bsonOptions: BSONSerializeOptions = {
  raw: false,
  promoteValues: true,
  promoteLongs: true,
  promoteBuffers: false,
  useBigInt64: false,
  // The driver only takes this one for a collection, not for a database.
  fieldsAsRaw: {}
}

const operators = ["in", "lt", "lte", "gt", "gte"]
const matchesNothing = { _id: { $in: [] } }
const cleanupBatchSize = 1000
const writeConflict = 112
const duplicateKey = 11000

type MongoIdOption = IdOption<Exclude<IdStrategy, "integer">>

export interface MongoDBAdapterOptions {
  /**
   * Who makes the IDs: `"uuid"` or your own function, for every table or for each. Random strings by
   * default. MongoDB can't make integers. Pass the same option to `createCollections`.
   */
  id?: MongoIdOption
}

/**
 * Pass a client that is connected to a replica set, and close it yourself. If the client is somewhere
 * else, such as in a Durable Object, pass a function that calls `runSteps` there.
 */
export function mongodbAdapter(
  client: MongoClient | ((steps: readonly Step[]) => Promise<unknown[]>),
  options: MongoDBAdapterOptions = {}
): DatabaseAdapter & {
  /** Whether the database makes the IDs of users, which decides what the client has to send. */
  readonly makesUserIds: false
} {
  if (typeof client !== "function") {
    checkMethods("mongodbAdapter needs a MongoClient, or a function that runs the steps", client, [
      "db",
      "withSession"
    ])
  }

  resolveMongoIds("mongodbAdapter", options)

  const runAll =
    typeof client === "function" ? client : (steps: readonly Step[]) => runSteps(client, steps)

  // The result of a step has the type that its method returns.
  async function run<T>(step: object): Promise<T> {
    const [result] = await runAll([step as Step])
    return result as T
  }

  return {
    id: options.id,
    makesUserIds: false,
    findOne: (table, input) => run({ findOne: table, ...input }),
    findMany: (table, input) => run({ findMany: table, ...input }),
    count: (table, input) => run({ count: table, ...input }),
    insert: (table, input) => run({ insert: table, ...input, result: "count" }),
    update: (table, input) => run({ update: table, ...input, result: "count" }),
    async delete(table, input) {
      // There's nothing to count.
      if (input.cleanup === true) {
        await run({ delete: table, ...input })
        return 0
      }

      return await run({ delete: table, ...input, result: "count" })
    },
    transaction: async <const S extends readonly Step[]>(steps: S) =>
      (await runAll(steps)) as StepResults<S>
  }
}

/**
 * Creates the collections and indexes that are missing, in the database that `mongodbAdapter` uses
 * with this client. It never changes or deletes any data.
 */
export async function createCollections(
  client: MongoClient,
  options: MongoDBAdapterOptions = {}
): Promise<void> {
  const ids = resolveMongoIds("createCollections", options)

  // Without this, a client with `w: 0` wouldn't notice that an index can't be created.
  const database = client.db(undefined, { writeConcern: { w: "majority" } })

  for (const { name, columns, indexes = [] } of tables) {
    const collection = await database.createCollection(toCamelCase(name))

    // Nothing is stored for a field without a value, so any number of records can have none.
    const neededIndexes = indexes.filter(
      ({ whereIn }) => whereIn === undefined || !hasDerivedCodeIds(ids)
    )

    const descriptions = neededIndexes.map((index) => ({
      key: Object.fromEntries(index.columns.map((column) => [toCamelCase(column), 1])),
      ...(index.unique === true && { unique: true }),
      ...(index.whereIn !== undefined && {
        partialFilterExpression: {
          [toCamelCase(index.whereIn.column)]: { $in: [...index.whereIn.values] }
        }
      }),
      ...(index.columns.every((name) =>
        columns.some((column) => column.name === name && column.notNull !== true)
      ) && { sparse: true })
    }))

    if (descriptions.length > 0) {
      await collection.createIndexes(descriptions)
    }
  }
}

function resolveMongoIds(name: string, options: MongoDBAdapterOptions): IdColumns {
  checkAdapterSettings(name, options, { id: null })
  const ids = resolveIds(options.id)
  const table = idTables.find((name) => ids[name].generate === null)

  if (table !== undefined) {
    throw new Error(`MongoDB can't make integers, so database.id can't be "integer" for '${table}'`)
  }

  return ids
}

/** Runs the steps in one transaction. The client has to be connected to a replica set. */
export async function runSteps(client: MongoClient, steps: readonly Step[]): Promise<unknown[]> {
  const db = client.db(undefined, bsonOptions)

  try {
    if (steps.every(isCleanup)) {
      for (const step of steps) {
        await cleanUp(db, step)
      }

      return steps.map((step) => getWriteResult(step, 0))
    }

    if (steps.length === 1 && isRead(steps[0]!) && !isDirect(client)) {
      return [await new StepRunner(db).run(steps[0]!)]
    }

    return await client.withSession((session) =>
      session.withTransaction(async () => {
        const runner = new StepRunner(db, session)
        const results: unknown[] = []

        for (const step of steps) {
          results.push(await runner.run(step))
        }

        return results
      }, transactionOptions)
    )
  } catch (error) {
    if (error instanceof MongoServerError && error.code === duplicateKey) {
      throw new DatabaseConstraintError("a unique value is already used", { cause: error })
    }

    throw error
  }
}

// The driver then also reads from a secondary, which can be behind. A secondary refuses transactions,
// so every read has to be in one.
function isDirect(client: MongoClient): boolean {
  return client.options.directConnection === true
}

// MongoDB can't skip records that another transaction is writing. It refuses the whole transaction
// instead, so this deletes in batches and splits the refused ones until only those are left out.
async function cleanUp(db: Db, step: DeleteStep): Promise<void> {
  const { delete: table, where } = step

  const find = (session?: ClientSession) =>
    db.collection(table, bsonOptions).find(compileWhere(table, where), {
      projection: { _id: 1 },
      readPreference: "primary",
      session
    })

  const documents = isDirect(db.client)
    ? await db.client.withSession((session) =>
        session.withTransaction(() => find(session).toArray(), transactionOptions)
      )
    : find()

  let ids: string[] = []

  for await (const { _id } of documents) {
    ids.push(String(_id))

    if (ids.length === cleanupBatchSize) {
      await cleanUpBatch(db, step, ids)
      ids = []
    }
  }

  await cleanUpBatch(db, step, ids)
}

async function cleanUpBatch(db: Db, step: DeleteStep, ids: string[]): Promise<void> {
  const { delete: table } = step

  if (ids.length < 1) {
    return
  }

  try {
    await db.client.withSession(async (session) => {
      session.startTransaction(transactionOptions)
      const where = { [table === "rateLimit" ? "key" : "id"]: { in: ids }, or: [step.where] }
      await new StepRunner(db, session).run({ ...step, where } as Step)
      await session.commitTransaction()
    })
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== writeConflict) {
      throw error
    }

    if (ids.length > 1) {
      const middle = Math.ceil(ids.length / 2)
      await cleanUpBatch(db, step, ids.slice(0, middle))
      await cleanUpBatch(db, step, ids.slice(middle))
    }
  }
}

class StepRunner {
  private db: Db
  private session: ClientSession | undefined
  /** What this transaction has written, so that another one that writes it can't be saved too. */
  private locked = new Set<string>()

  constructor(db: Db, session?: ClientSession) {
    this.db = db
    this.session = session
  }

  public async run(step: Step): Promise<unknown> {
    if ("findOne" in step || "findMany" in step) {
      return await this.find(step)
    }

    if ("count" in step) {
      const filter = compileWhere(step.count, step.where)
      return await this.getCollection(step.count).countDocuments(filter, this.readOptions)
    }

    if ("insert" in step) {
      const id = await this.insert(step)
      return step.result === "id" ? id : getWriteResult(step, id === null ? 0 : 1)
    }

    const count = "update" in step ? await this.update(step) : await this.delete(step)

    return getWriteResult(step, count)
  }

  private get readOptions() {
    return this.session === undefined
      ? ({ readPreference: "primary", readConcern: { level: "snapshot" } } as const)
      : { session: this.session }
  }

  private getCollection(table: TableName): Collection<{ _id: string; [field: string]: unknown }> {
    return this.db.collection(table, bsonOptions)
  }

  private async aggregate(table: TableName, pipeline: Document[]): Promise<Document[]> {
    return await this.getCollection(table).aggregate(pipeline, this.readOptions).toArray()
  }

  private async find(step: FindStep): Promise<unknown> {
    const table = "findOne" in step ? step.findOne : step.findMany
    const includes = Object.entries((step.include ?? {}) as Include)
    const $sort: Document = {}

    for (const [field, direction] of "findMany" in step ? (step.orderBy ?? []) : []) {
      $sort[getName(table, field)] ??= direction === "asc" ? 1 : -1
    }

    const fields = [
      "_id",
      ...step.select.map((field) => getName(table, field)),
      ...includes.map((_, index) => `include${index}`)
    ]

    const documents = await this.aggregate(table, [
      ...compileConditions(table, step.where, step.when),
      ...(Object.keys($sort).length < 1 ? [] : [{ $sort }]),
      ...("findOne" in step ? [{ $limit: 1 }] : []),
      ...includes.map(([, include], index) =>
        compileLookup(`include${index}`, table, include, 0, include.select)
      ),
      { $project: Object.fromEntries(fields.map((field) => [field, 1])) }
    ])

    const records = documents.map((document) => ({
      ...readFields(table, document, step.select),
      ...Object.fromEntries(
        includes.map(([name, include], index) => {
          const [related] = document[`include${index}`]
          return [
            name,
            related === undefined ? null : readFields(include.table, related, include.select)
          ]
        })
      )
    }))

    return "findMany" in step ? records : (records[0] ?? null)
  }

  private async findIds(
    table: TableName,
    where: Where,
    when?: readonly Check[]
  ): Promise<string[]> {
    const pipeline = [...compileConditions(table, where, when), { $project: { _id: 1 } }]
    return (await this.aggregate(table, pipeline)).map(({ _id }) => _id)
  }

  // Null if the record in `from` doesn't exist, or a check doesn't pass.
  private async findParent(
    from: Source | undefined,
    when: readonly Check[] = []
  ): Promise<Document | null> {
    if (from !== undefined) {
      const [document] = await this.aggregate(
        from.table,
        compileConditions(from.table, from.where, when)
      )

      return document ?? null
    }

    if (when.length < 1) {
      return {}
    }

    const pipeline = [{ $documents: [{}] }, ...compileChecks("user", when)]
    const [document] = await this.db.aggregate(pipeline, this.readOptions).toArray()
    return document ?? null
  }

  // Returns the ID, or null if nothing was inserted or changed.
  private async insert(step: InsertStep): Promise<string | null> {
    const { insert: table, from, values, when, onConflict, conflictFields } = step
    const parent = await this.findParent(from, when)

    if (parent === null) {
      return null
    }

    // A verification ends with the one it belongs to, so that one can't be deleted at the same time.
    if (table === "verification" && from?.table === "verification") {
      await this.lock("verification", parent._id)
    }

    const document: Document = { ...defaultValues[table] }

    for (const [field, value] of Object.entries(values)) {
      const stored = readValue(value, from, parent)

      if ((stored ?? null) !== null) {
        document[getName(table, field)] = stored
      } else {
        delete document[getName(table, field)]
      }
    }

    for (const field of requiredFields[table]) {
      if (!(getName(table, field) in document)) {
        throw new Error(`${field} is missing`)
      }
    }

    const writeId = new ObjectId()
    const { _id, ...fields } = document

    if (onConflict === undefined) {
      await this.getCollection(table).insertOne(
        { _id, ...fields, writeId },
        { session: this.session }
      )

      this.locked.add(`${table}:${_id}`)
      await this.lockReferences(table, document)
      return _id
    }

    const key: Document =
      conflictFields === undefined
        ? { _id }
        : Object.fromEntries(conflictFields.map((field) => [field, document[field]]))

    // Only the first one that matches changes the record, because it also changes the write ID.
    const { upsertedCount, modifiedCount } = await this.getCollection(table).bulkWrite(
      [
        {
          updateOne: {
            filter: key,
            update: {
              $setOnInsert: { ...(conflictFields !== undefined && { _id }), ...fields, writeId }
            },
            upsert: true
          }
        },
        ...onConflict.map(({ where = {}, set }) => ({
          updateOne: {
            filter: { $and: [{ ...key, writeId: { $ne: writeId } }, compileWhere(table, where)] },
            update: compileSet(table, set, writeId)
          }
        }))
      ],
      { session: this.session }
    )

    if (upsertedCount > 0) {
      await this.lockReferences(table, document)
    } else if (
      modifiedCount > 0 &&
      onConflict.some(({ set }) => getReferences(table).some(({ field }) => field in set))
    ) {
      const saved = await this.getCollection(table).findOne(key, { session: this.session })
      await this.lockReferences(table, saved!)
    }

    return upsertedCount + modifiedCount > 0 ? _id : null
  }

  private async update(step: UpdateStep): Promise<number> {
    const { update: table, from, where, when } = step
    let { set }: { set: Document } = step
    let filter: Document

    if (from !== undefined) {
      const record = await this.findParent(from, when)

      if (record === null) {
        return 0
      }

      filter = compileWhere(table, where, { table: from.table, record })

      set = Object.fromEntries(
        Object.entries(set).map(([field, value]) => [field, readValue(value, from, record) ?? null])
      )
    } else if (when !== undefined) {
      filter = { _id: { $in: await this.findIds(table, where, when) } }
    } else {
      filter = compileWhere(table, where)
    }

    const { matchedCount } = await this.getCollection(table).updateMany(
      filter,
      compileSet(table, set, new ObjectId()),
      { session: this.session }
    )

    if (matchedCount > 0) {
      const { id } = where as Where

      if (typeof id === "string") {
        this.locked.add(`${table}:${id}`)
      }

      await this.lockReferences(table, set)
    }

    return matchedCount
  }

  private async delete({ delete: table, where, when, cascade }: DeleteStep): Promise<number> {
    if (cascade === true) {
      return await this.remove(table, await this.findVerificationIds(where, when))
    }

    // The IDs of every record can be too many for one filter.
    if (when === undefined && Object.keys(where).length < 1) {
      for (const { table: name, field } of references.filter(({ target }) => target === table)) {
        await this.delete({ delete: name, where: { [field]: { not: null } } } as DeleteStep)
      }

      return await this.deleteMany(table, {})
    }

    return when === undefined && !isReferredTo(table)
      ? await this.deleteMany(table, compileWhere(table, where))
      : await this.remove(table, await this.findIds(table, where, when))
  }

  private async findVerificationIds(
    where: Where,
    when: readonly Check[] | undefined
  ): Promise<string[]> {
    const documents = await this.aggregate("verification", [
      ...compileConditions("verification", where, when),
      {
        $graphLookup: {
          from: "verification",
          startWith: "$_id",
          connectFromField: "_id",
          connectToField: "targetId",
          restrictSearchWithMatch: { action: { $in: [...relatedVerificationActions] } },
          as: "related"
        }
      },
      { $project: { "related._id": 1 } }
    ])

    return documents.flatMap(({ _id, related }) => [
      _id,
      ...related.map((document: Document) => document._id)
    ])
  }

  // Also deletes the records that refer to them, without counting those.
  private async remove(table: TableName, ids: readonly string[]): Promise<number> {
    if (ids.length < 1) {
      return 0
    }

    for (const { table: name, field } of references.filter(({ target }) => target === table)) {
      const where = { [field]: { in: ids } }

      if (isReferredTo(name)) {
        await this.remove(name, await this.findIds(name, where))
      } else {
        await this.deleteMany(name, compileWhere(name, where))
      }
    }

    return await this.deleteMany(table, { _id: { $in: [...ids] } })
  }

  private async deleteMany(table: TableName, filter: Document): Promise<number> {
    const options = { session: this.session }
    this.locked.clear()
    return (await this.getCollection(table).deleteMany(filter, options)).deletedCount
  }

  // Writes the record, so that a transaction that deletes it can't be saved too.
  private async lock(table: TableName, _id: string): Promise<boolean> {
    const key = `${table}:${_id}`

    if (this.locked.has(key)) {
      return true
    }

    const { matchedCount } = await this.getCollection(table).updateOne(
      { _id },
      { $set: { writeId: new ObjectId() } },
      { session: this.session }
    )

    if (matchedCount > 0) {
      this.locked.add(key)
    }

    return matchedCount > 0
  }

  private async lockReferences(table: TableName, values: Document): Promise<void> {
    for (const { field, target } of getReferences(table)) {
      const _id = values[field] ?? null

      if (_id === null) {
        continue
      }

      if (!(await this.lock(target, _id))) {
        throw new DatabaseConstraintError(`the ${target} doesn't exist`)
      }
    }
  }
}

function getReferences(table: TableName): typeof references {
  return references.filter((reference) => reference.table === table)
}

function isReferredTo(table: TableName): boolean {
  return references.some(({ target }) => target === table)
}

function isRead(step: Step): boolean {
  return "findOne" in step || "findMany" in step || "count" in step
}

function isCleanup(step: Step): step is DeleteStep {
  return "delete" in step && step.cleanup === true
}

function getWriteResult(step: Step, count: number): number | undefined {
  return "result" in step && step.result === "count" ? count : undefined
}

function getName(table: TableName, field: string): string {
  return field === (table === "rateLimit" ? "key" : "id") ? "_id" : field
}

// Without a value, one of these counts as false. An app can write its own users.
function isUserFlag(table: TableName, field: string): boolean {
  return table === "user" && userFlags.some((flag) => flag === field)
}

function getValue(value: unknown): unknown {
  if (value === undefined) {
    throw new Error("a value is undefined")
  }

  // MongoDB would save 1970 instead.
  if (value instanceof Date && Number.isNaN(value.getTime())) {
    throw new Error("a date is invalid")
  }

  return value
}

function readValue(value: unknown, from: Source | undefined, parent: Document): unknown {
  if (!isParentField(value)) {
    return getValue(value)
  }

  if (from === undefined) {
    throw new Error("there is no parent record")
  }

  return parent[getName(from.table, value.parent)]
}

function isObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Uint8Array) &&
    !(value instanceof Date)
  )
}

function isParentField(value: unknown): value is ParentField {
  return isObject(value) && "parent" in value
}

function readFields(table: TableName, document: Document, fields: readonly string[]): Document {
  return Object.fromEntries(
    fields.map((field) => {
      const value = document[getName(table, field)] ?? (isUserFlag(table, field) ? false : null)

      // An app can write its own users, and MongoDB takes any type.
      if (value !== null && dateFields[table].includes(field) && !(value instanceof Date)) {
        throw new Error(`the field '${field}' is not a date`)
      }

      return [field, value instanceof Binary ? Uint8Array.from(value.value()) : value]
    })
  )
}

function compileWhere(
  table: TableName,
  { or, ...fields }: Where,
  parent: Parent = { table, path: "$" }
): Document {
  const conditions = Object.entries(fields).flatMap(([field, condition]) => {
    const compiled = compileCondition(getName(table, field), condition, parent)

    return isUserFlag(table, field) && matchesFalse(condition)
      ? compiled.map((filter) => ({ $or: [filter, { [field]: null }] }))
      : compiled
  })

  if (or !== undefined) {
    conditions.push(
      or.length < 1
        ? matchesNothing
        : { $or: or.map((where) => compileWhere(table, where, parent)) }
    )
  }

  return conditions.length < 1 ? {} : { $and: conditions }
}

function matchesFalse(condition: unknown): boolean {
  return isObject(condition)
    ? Object.entries(condition).every(([operator, value]) =>
        operator === "in"
          ? (value as unknown[]).includes(false)
          : operator === "not" && value === true
      )
    : condition === false
}

// A comparison only matches a field that has a value, but `$ne` also matches one that has none.
function compileCondition(name: string, condition: unknown, parent: Parent): Document[] {
  if (!isObject(condition)) {
    return [{ [name]: { $eq: getValue(condition) } }]
  }

  return Object.entries(condition).flatMap(([operator, value]): Document[] => {
    if (operator === "parent") {
      return compileParentCondition(name, "$eq", value as string, parent)
    }

    if (operator !== "not") {
      // Any other name would reach MongoDB as one of its own operators.
      if (!operators.includes(operator)) {
        throw new Error(`'${operator}' is not an operator`)
      }

      const compared = operator === "in" ? (value as unknown[]).map(getValue) : getValue(value)
      return [{ [name]: { [`$${operator}`]: compared } }]
    }

    return isParentField(value)
      ? compileParentCondition(name, "$ne", value.parent, parent)
      : [{ [name]: { $nin: [null, getValue(value)] } }]
  })
}

function compileParentCondition(
  name: string,
  operator: "$eq" | "$ne",
  field: string,
  parent: Parent
): Document[] {
  const parentName = getName(parent.table, field)

  if ("record" in parent) {
    const value = parent.record[parentName] ?? null

    if (value === null) {
      return [matchesNothing]
    }

    return [{ [name]: operator === "$eq" ? { $eq: value } : { $nin: [null, value] } }]
  }

  const path = `${parent.path}${parentName}`

  return [
    { [name]: { $ne: null } },
    { $expr: { [operator]: [`$${name}`, path] } },
    { $expr: { $gt: [path, null] } }
  ]
}

function compileConditions(
  table: TableName,
  where: Where,
  when: readonly Check[] = []
): Document[] {
  return [{ $match: compileWhere(table, where) }, ...compileChecks(table, when)]
}

function compileChecks(table: TableName, when: readonly Check[]): Document[] {
  const lookups: Document[] = []

  const compileCheck = (check: Check): Document => {
    if ("anyOf" in check) {
      const groups = check.anyOf.map(compileGroup)
      return groups.length < 1 ? matchesNothing : { $or: groups }
    }

    const related =
      "exists" in check ? check.exists : "missing" in check ? check.missing : check.count

    // Skips as many as there can be, so finding one more means there are too many.
    const skip = "lt" in check ? Math.ceil(check.lt) - 1 : 0

    if (skip < 0) {
      return matchesNothing
    }

    if (skip > Number.MAX_SAFE_INTEGER) {
      return {}
    }

    const name = `check${lookups.length}`
    lookups.push(compileLookup(name, table, { table: related, where: check.where }, skip, []))
    return { [`${name}.0`]: { $exists: "exists" in check } }
  }

  const compileGroup = (checks: readonly Check[]): Document =>
    checks.length < 1 ? {} : { $and: checks.map(compileCheck) }

  const filter = compileGroup(when)
  return when.length < 1 ? [] : [...lookups, { $match: filter }]
}

function compileLookup(
  name: string,
  parentTable: TableName,
  { table, where }: { table: TableName; where: Where },
  skip: number,
  select: readonly string[]
): Document {
  const fields = ["_id", ...select.map((field) => getName(table, field))]
  const entry = Object.entries(where).find(([, value]) => isParentField(value))
  let join: Document = {}

  // `$expr` can't use a sparse index, and this can. It would also match two fields without a value.
  if (entry !== undefined) {
    const [field, { parent, ...others }] = entry as [string, ParentField]
    join = { localField: getName(parentTable, parent), foreignField: getName(table, field) }
    where = { ...where, [field]: { not: null, ...others } }
  }

  return {
    $lookup: {
      from: table,
      ...join,
      let: { parent: "$$ROOT" },
      pipeline: [
        { $match: compileWhere(table, where, { table: parentTable, path: "$$parent." }) },
        { $skip: skip },
        { $limit: 1 },
        { $project: Object.fromEntries(fields.map((field) => [field, 1])) }
      ],
      as: name
    }
  }
}

// MongoDB doesn't write a record that stays the same, so the write ID always changes.
function compileSet(table: TableName, set: Document, writeId: ObjectId): Document {
  const $set: Document = { writeId }
  const $unset: Document = {}
  const $max: Document = {}
  const $inc: Document = {}

  for (const [field, value] of Object.entries(set)) {
    const name = getName(table, field)

    if (value === null) {
      if (requiredFields[table].includes(field)) {
        throw new Error(`${field} is missing`)
      }

      $unset[name] = ""
    } else if (!isObject(value)) {
      $set[name] = getValue(value)
    } else if ("max" in value) {
      $max[name] = getValue(value.max)
    } else if (!("increment" in value)) {
      throw new Error(`${field} has an unknown value`)
    } else {
      $inc[name] = value.increment
    }
  }

  return { $set, $unset, $max, $inc }
}
