import {
  type InsertInput,
  type InsertStep,
  singletonVerificationActions,
  type TableName
} from "./database_adapter"
import type { Dialect } from "./database_names"
import { generateItemId } from "./random"
import type { SharedServer } from "./server"

export const idTables = [
  "user",
  "session",
  "verification",
  "passkey",
  "oauthAccount",
  "twoFactor",
  "recoveryCode"
] as const

export type IdTable = Extract<TableName, (typeof idTables)[number]>

/** Returns a new ID for a record of the table. */
export type GenerateId = (table: IdTable) => string

/**
 * - `"integer"`: the database counts up. SQLite and Postgres only.
 * - `"uuid"`: Postgres makes them with the default of a `uuid` column. Anywhere else auth.ts does,
 *   and stores text.
 * - A function: your own IDs, stored as text.
 * - `type: "uuid"` with `generate`: your own UUIDs, in a `uuid` column on Postgres.
 */
export type IdStrategy = "integer" | "uuid" | GenerateId | { type: "uuid"; generate: GenerateId }

/** One strategy for every table, or one for each. Tables without any have random strings. */
export type IdOption<Strategy extends IdStrategy = IdStrategy> =
  | Strategy
  | ({ [K in IdTable]?: Strategy } & {
      /** For the tables that aren't listed. Random strings by default. */
      default?: Strategy
      type?: never
      generate?: never
    })

export type IdStorage = "text" | "integer" | "uuid"

export interface IdColumn {
  storage: IdStorage
  /** Null when the database makes the ID while it inserts the record. */
  generate: (() => string) | null
}

export type IdColumns = Readonly<Record<IdTable, IdColumn>>

const randomStrings: IdColumn = { storage: "text", generate: generateItemId }

export const defaultIds: IdColumns = resolveIds(undefined)

/**
 * Whether a code has the ID of the verification it belongs to, with its action. That's only so while the
 * app doesn't choose the IDs of verifications. It needs no index to keep one of each.
 */
export function hasDerivedCodeIds({ verification }: IdColumns): boolean {
  return verification.generate === generateItemId
}

/** The user ID isn't known before sign-up ends, so passkeys get another value to find the user by. */
export function hasWebauthnUserHandles({ user }: IdColumns): boolean {
  return user.generate === null
}

// Never runs a function, because the CLI needs this too.
export function resolveIds(option: IdOption | undefined, dialect?: Dialect): IdColumns {
  const strategies = isTableOption(option) ? option : { default: option }

  for (const [name, strategy] of Object.entries(strategies)) {
    if (name !== "default" && !(idTables as readonly string[]).includes(name)) {
      throw new Error(`database.id has no table '${name}'. It has ${idTables.join(", ")}`)
    }

    if (strategy !== undefined) {
      checkStrategy(name, strategy)
    }
  }

  return Object.fromEntries(
    idTables.map((table) => [
      table,
      resolveStrategy(table, strategies[table] ?? strategies.default, dialect)
    ])
  ) as Record<IdTable, IdColumn>
}

function isTableOption(option: IdOption | undefined): option is Exclude<IdOption, IdStrategy> {
  return typeof option === "object" && option !== null && !("type" in option)
}

function checkStrategy(name: string, strategy: unknown): void {
  const isUUID =
    typeof strategy === "object" &&
    strategy !== null &&
    "type" in strategy &&
    strategy.type === "uuid" &&
    "generate" in strategy &&
    typeof strategy.generate === "function" &&
    // A table next to them would be ignored.
    Object.keys(strategy).length === 2

  if (strategy !== "integer" && strategy !== "uuid" && typeof strategy !== "function" && !isUUID) {
    throw new Error(
      `database.id must be "integer", "uuid", a function, or { type: "uuid", generate } for '${name}'`
    )
  }
}

function resolveStrategy(
  table: IdTable,
  strategy: IdStrategy | undefined,
  dialect: Dialect | undefined
): IdColumn {
  const hasUUIDs = dialect === "postgresql"

  if (strategy === undefined) {
    return randomStrings
  }

  if (strategy === "integer") {
    return { storage: "integer", generate: null }
  }

  if (strategy === "uuid") {
    return hasUUIDs
      ? { storage: "uuid", generate: null }
      : { storage: "text", generate: () => crypto.randomUUID() }
  }

  if (typeof strategy === "function") {
    return { storage: "text", generate: () => checkText(table, strategy(table)) }
  }

  return {
    storage: hasUUIDs ? "uuid" : "text",
    generate: () => checkUUID(table, strategy.generate(table))
  }
}

const maxIdBytes = 128
// Passkeys have the user ID in them, and this is the most that fits.
const maxUserIdBytes = 64

function checkText(table: IdTable, id: unknown): string {
  if (typeof id !== "string" || id === "") {
    throw new Error(`database.id must return a string that isn't empty for '${table}'`)
  }

  const bytes = new TextEncoder().encode(id)
  const maxBytes = table === "user" ? maxUserIdBytes : maxIdBytes

  if (bytes.length > maxBytes) {
    throw new Error(`database.id must return at most ${maxBytes} bytes for '${table}'`)
  }

  // Half of a surrogate pair would come back as another character.
  if (new TextDecoder().decode(bytes) !== id || /\p{Cc}/u.test(id)) {
    throw new Error(`database.id must return valid text without control characters for '${table}'`)
  }

  // The IDs that codes have without the option. Some can still be there after the app adds it, and it can
  // be removed again.
  if (
    table === "verification" &&
    singletonVerificationActions.some((action) => id.endsWith(`_${action}`))
  ) {
    throw new Error("database.id must not return the ID of a code for 'verification'")
  }

  return id
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function checkUUID(table: IdTable, id: unknown): string {
  // Postgres always returns them in lower case.
  const uuid = typeof id === "string" ? id.toLowerCase() : ""

  if (!uuidPattern.test(uuid)) {
    throw new Error(`database.id must return a UUID for '${table}'`)
  }

  return uuid
}

const maxInteger = 2n ** 63n - 1n

/** Whether a record can have this ID, written the way the database returns it. */
export function isStorableId(id: unknown, storage: IdStorage): id is string {
  if (typeof id !== "string") {
    return false
  }

  if (storage === "integer") {
    return /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= maxInteger
  }

  return storage === "text" || uuidPattern.test(id)
}

type WithIds = Pick<SharedServer, "ids">

/** Null when the database makes it. Then only the result of the step that inserts it has it. */
export function createId({ ids }: WithIds, table: IdTable): string | null {
  return ids[table].generate?.() ?? null
}

export function createIdValues(id: string | null): { id?: string } {
  return id === null ? {} : { id }
}

/** Inserts a new record and never changes one, so its ID can be the result. */
export type NewRecordInput<K extends IdTable> = Omit<
  InsertInput<K>,
  "onConflict" | "conflictFields"
>

export type NewRecordStep<K extends IdTable> = { insert: K } & NewRecordInput<K>

/** For a step that has no other use for its result. */
export function createIdResult(id: string | null): { result: "id" } | { result?: never } {
  return id === null ? { result: "id" } : {}
}

/** Inserts a single record. Returns its ID, or null if nothing was inserted. */
export async function insertRecord<K extends IdTable>(
  server: Pick<SharedServer, "ids" | "database">,
  table: K,
  input: NewRecordInput<K>
): Promise<string | null> {
  const id = createId(server, table)

  if (id === null) {
    const step = { insert: table, ...input, result: "id" } as unknown as InsertStep<"user">
    const [insertedId] = await server.database.transaction([step])
    return insertedId as string | null
  }

  const count = await server.database.insert(table, { ...input, values: { ...input.values, id } })
  return count < 1 ? null : id
}
