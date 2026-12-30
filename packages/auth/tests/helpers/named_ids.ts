import type { DatabaseAdapter } from "../../src/database_adapter"
import type { IdStorage } from "../../src/ids"

// The first one is the end of a shorter name, so the IDs have the same order as their names.
const characters = ' "0123456789abcdefghijklmnopqrstuvwxyz'
// The integer of a longer one doesn't fit in a number.
const maxLength = 9
const names = new Map<string, string>()

/** An ID that the column can have for the name a test uses, such as "a" or "change". */
export function toNamedId(name: string, storage: IdStorage): string {
  if (storage === "text") {
    return name
  }

  const digits = Array.from(name.padEnd(maxLength), (character) => characters.indexOf(character))

  if (name === "" || digits.length > maxLength || digits.includes(-1)) {
    throw new Error(`'${name}' can't be the name of an ID`)
  }

  const id =
    storage === "integer"
      ? String(digits.reduce((number, digit) => number * characters.length + digit, 0))
      : Buffer.from(digits)
          .toString("hex")
          .padEnd(32, "0")
          .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")

  names.set(id, name)
  return id
}

const idFields = new Set(["id", "userId", "sessionId", "targetId"])

// Maps the IDs in steps and records, and in conditions such as { id: { in: ["a", "b"] } }.
function mapIds(value: unknown, map: (id: string) => string, isId = false): unknown {
  if (typeof value === "string") {
    return isId ? map(value) : value
  }

  if (Array.isArray(value)) {
    return value.map((item) => mapIds(item, map, isId))
  }

  if (value === null || typeof value !== "object" || value.constructor !== Object) {
    return value
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      // The parent of a condition is the name of a field.
      mapIds(item, map, idFields.has(key) || (isId && key !== "parent"))
    ])
  )
}

/**
 * The same adapter for a test that calls its records "a" or "change". The database gets integers or
 * UUIDs if its IDs are, and the test gets the names back. Any other ID stays what it is.
 */
export function nameIds(database: DatabaseAdapter, storage: IdStorage): DatabaseAdapter {
  if (storage === "text") {
    return database
  }

  const toIds = (input: unknown) => mapIds(input, (name) => toNamedId(name, storage)) as never
  const toNames = (result: unknown) => mapIds(result, (id) => names.get(id) ?? id) as never

  return {
    findOne: async (table, input) => toNames(await database.findOne(table, toIds(input))),
    findMany: async (table, input) => toNames(await database.findMany(table, toIds(input))),
    count: (table, input) => database.count(table, toIds(input)),
    insert: (table, input) => database.insert(table, toIds(input)),
    update: (table, input) => database.update(table, toIds(input)),
    delete: (table, input) => database.delete(table, toIds(input)),
    transaction: async (steps) => toNames(await database.transaction(toIds(steps)))
  }
}
