import * as auth from "@auth-ts/auth"
import {
  type DatabaseAdapter,
  type DatabaseRecords,
  type Step,
  type StepResults
} from "@auth-ts/auth/adapters"
import { sqlAdapter, type SQLAdapterOptions, type SQLDriver } from "@auth-ts/auth/adapters/sql"

// @ts-expect-error the contract is only available from /adapters
type _RootAdapter = auth.DatabaseAdapter
// @ts-expect-error storage records are only available from /adapters
type _RootRecords = auth.DatabaseRecords
// @ts-expect-error transaction steps are only available from /adapters
type _RootStep = auth.Step

// A third-party adapter that reports transactions before passing them to a SQL database.
export function withLogging(
  driver: SQLDriver,
  options: SQLAdapterOptions,
  log: (steps: readonly Step[]) => void
): DatabaseAdapter {
  const sql = sqlAdapter(driver, options)
  return {
    findOne: (table, input) => sql.findOne(table, input),
    findMany: (table, input) => sql.findMany(table, input),
    count: (table, input) => sql.count(table, input),
    insert: (table, input) => sql.insert(table, input),
    update: (table, input) => sql.update(table, input),
    delete: (table, input) => sql.delete(table, input),
    transaction<const S extends readonly Step[]>(steps: S): Promise<StepResults<S>> {
      log(steps)
      return sql.transaction(steps)
    }
  }
}

export async function readUserId(
  database: DatabaseAdapter,
  id: string
): Promise<string | undefined> {
  const [user] = await database.transaction([{ findOne: "user", where: { id }, select: ["id"] }])
  const result: Pick<DatabaseRecords["user"], "id"> | null = user
  // @ts-expect-error only id was selected
  type _Email = NonNullable<typeof user>["emailAddress"]
  return result?.id
}
