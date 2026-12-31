import type { DatabaseAdapter, Step, StepOptions } from "./database_adapter"
import { logActionInternalError } from "./logging"
import type { ActionServer } from "./server"

// An app without an option can share its database with one that has it, for example while a new config is
// deployed. So every app asks what the account it's working on needs, each time.

/** Tells the database with each step which of the flags it may not have. */
export function withOptionalFlags(
  database: DatabaseAdapter,
  optionalFlags: NonNullable<StepOptions["optionalFlags"]>
): DatabaseAdapter {
  if (optionalFlags.length < 1) {
    return database
  }

  const add = <T extends object>(input: T) => ({ ...input, optionalFlags })

  const methods: Omit<Record<keyof DatabaseAdapter, unknown>, "id"> = {
    findOne: (table: "user", input: any) => database.findOne(table, add(input)),
    findMany: (table: "user", input: any) => database.findMany(table, add(input)),
    count: (table: "user", input: any) => database.count(table, add(input)),
    insert: (table: "user", input: any) => database.insert(table, add(input)),
    update: (table: "user", input: any) => database.update(table, add(input)),
    delete: (table: "user", input: any) => database.delete(table, add(input)),
    transaction: (steps: readonly Step[]) => database.transaction(steps.map(add))
  }

  // Everything else that an adapter has stays the same, such as what the CLI reads. Assigning the
  // methods would fail for one that is frozen.
  return Object.create(database, Object.getOwnPropertyDescriptors(methods))
}

/** Logs why someone was refused, if their account needs an option that this app doesn't have. */
export function logMissingOption(server: ActionServer, errorCode: string): void {
  if (errorCode === "passkey_required" && !server.passkeyOnlyTables) {
    logActionInternalError(
      server,
      "this account only allows passkeys, but createAuth doesn't have passkey: { allowPasskeyOnly: true }. Add it, with enabled: false to keep passkeys off."
    )
  } else if (
    ["two_factor_required", "two_factor_not_verified", "used_for_two_factor"].includes(errorCode) &&
    !server.twoFactor
  ) {
    logActionInternalError(
      server,
      "this account has two-step verification, but createAuth doesn't have password: { twoFactor }. Add it, with enabled: false to stop new registrations."
    )
  }
}
