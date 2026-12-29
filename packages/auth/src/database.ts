import {
  type CountInput,
  type DatabaseAdapter,
  DatabaseConstraintError,
  type DeleteInput,
  type FieldName,
  type FindManyInput,
  type FindOneInput,
  type FoundRecord,
  type Include,
  type InsertInput,
  type Step,
  type StepResults,
  type TableName,
  type UpdateInput
} from "./database_adapter"
import {
  type AuthDatabaseNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable
} from "./database_names"
import type { DatabaseMakesUserIds } from "./client_types"
import { checkSwitch, isPlainObject } from "./feature_options"
import { type IdColumns, type IdOption, resolveIds } from "./ids"
import { checkSettings } from "./option_checks"
import { hasWebauthnUserHandles } from "./schema"
import type { SharedServer } from "./server"
import { toUnixSeconds } from "./time"
import { createCleanupSteps } from "./verification"
import {
  compileStep,
  type DatabaseStatement,
  getColumnName,
  getTableName,
  toDialectStatement
} from "./database_statements"
import { stripErrorParams } from "./error_redaction"

export interface AuthDatabaseDriver {
  /** Returns the rows, each with its values in the order of the columns. */
  query(statement: string, params: unknown[]): Promise<unknown[][]>
  /** Runs the statements in order, and undoes all of them if one fails. Returns the rows of each. */
  transaction(statements: DatabaseStatement[]): Promise<unknown[][][]>
}

export interface AuthDatabaseOptions extends AuthDatabaseDriver, AuthDatabaseNames {
  /** `"sqlite"` unless you set it. */
  dialect?: Dialect
  /** Who makes the IDs, for every table or for each. Random strings by default. */
  id?: IdOption
}

/** The adapter for Drizzle and `createAuthDatabase`. */
export class AuthDatabase<MakesUserIds extends boolean = boolean> implements DatabaseAdapter {
  public readonly dialect: Dialect
  public readonly names: AuthDatabaseNames
  public readonly id: IdOption | undefined
  public readonly ids: IdColumns
  /** Also in the type, because it decides what the client has to send. */
  public readonly makesUserIds: MakesUserIds
  private driver: AuthDatabaseDriver

  constructor(
    driver: AuthDatabaseDriver,
    dialect: Dialect,
    names: AuthDatabaseNames,
    id?: IdOption
  ) {
    this.driver = driver
    this.dialect = dialect
    this.names = names
    this.id = id
    this.ids = resolveIds(id, dialect)
    this.makesUserIds = hasWebauthnUserHandles(this.ids) as MakesUserIds
  }

  public async findOne<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include | undefined = Record<never, never>
  >(table: K, input: FindOneInput<K, S, I>): Promise<FoundRecord<K, S, I> | null> {
    for (const field of input.optional ?? []) {
      if (!(await this.hasColumn(table, field))) {
        return null
      }
    }

    return (await this.run({ findOne: table, ...input } as Step)) as FoundRecord<K, S, I> | null
  }

  public async findMany<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include | undefined = Record<never, never>
  >(table: K, input: FindManyInput<K, S, I>): Promise<FoundRecord<K, S, I>[]> {
    return (await this.run({ findMany: table, ...input } as Step)) as FoundRecord<K, S, I>[]
  }

  public async count<K extends TableName>(table: K, input: CountInput<K>): Promise<number> {
    return (await this.run({ count: table, ...input } as Step)) as number
  }

  public async insert<K extends TableName>(table: K, input: InsertInput<K>): Promise<number> {
    return (await this.run({ insert: table, ...input, result: "count" } as Step)) as number
  }

  public async update<K extends TableName>(table: K, input: UpdateInput<K>): Promise<number> {
    return (await this.run({ update: table, ...input, result: "count" } as Step)) as number
  }

  public async delete<K extends TableName>(table: K, input: DeleteInput<K>): Promise<number> {
    return (await this.run({ delete: table, ...input, result: "count" } as Step)) as number
  }

  public async transaction<const S extends readonly Step[]>(steps: S): Promise<StepResults<S>> {
    const compiled = steps.map((step, index) =>
      compileStep(step, this.dialect, this.ids, {
        previous: steps[index - 1],
        next: steps[index + 1]
      })
    )

    const statements = compiled.map(({ statement, params }) => ({
      statement: toDialectStatement(statement, this.dialect, this.names),
      params
    }))

    const results = await withConstraintError(() =>
      retryConflicts(() => this.driver.transaction(statements))
    )

    return compiled.map(({ readResult }, index) => readResult(results[index]!)) as StepResults<S>
  }

  private async run(step: Step): Promise<unknown> {
    const { statement, params, readResult } = compileStep(step, this.dialect, this.ids)

    const rows = await withConstraintError(() =>
      this.driver.query(toDialectStatement(statement, this.dialect, this.names), params)
    )

    return readResult(rows)
  }

  private async hasColumn(table: TableName, field: string): Promise<boolean> {
    const isPostgres = this.dialect === "postgresql"

    // Names in capitals aren't renamed.
    const rows = await withConstraintError(() =>
      this.driver.query(
        isPostgres
          ? "SELECT 1 FROM PG_ATTRIBUTE WHERE ATTRELID = TO_REGCLASS($1) AND ATTNAME = $2"
          : "SELECT 1 FROM PRAGMA_TABLE_INFO(?) WHERE NAME = ?",
        [
          quoteName(renameTable(getTableName(table), this.names), this.dialect),
          renameColumn(getColumnName(table, field), this.names)
        ]
      )
    )

    return rows.length > 0
  }
}

// Expired rows are ignored everywhere, so this only keeps the tables small.
export async function cleanDatabase({
  database,
  allowRememberDevice,
  session
}: SharedServer): Promise<void> {
  await database.transaction(
    createCleanupSteps(allowRememberDevice, toUnixSeconds(new Date()), session.maxAge)
  )
}

// Waits a day, because the clock of another server can be behind.
export async function cleanRateLimits(database: DatabaseAdapter): Promise<void> {
  await database.delete("rateLimit", {
    where: { resetAt: { lte: Date.now() - 24 * 60 * 60 * 1000 } },
    cleanup: true
  })
}

const optionNames: Record<keyof AuthDatabaseOptions, null> = {
  query: null,
  transaction: null,
  dialect: null,
  id: null,
  plural: null,
  camelCase: null
}

/** Connects SQLite or Postgres without Drizzle, through two functions that run SQL. */
export function createAuthDatabase<
  const Id extends IdOption | undefined = undefined,
  D extends Dialect = "sqlite"
>(
  options: AuthDatabaseOptions & { id?: Id; dialect?: D }
): AuthDatabase<DatabaseMakesUserIds<{ id: Id; dialect: D }>> {
  const { dialect = "sqlite", plural = false, camelCase = false, id } = options

  for (const name of ["query", "transaction"] as const) {
    if (typeof options[name] !== "function") {
      throw new Error(`createAuthDatabase needs a ${name} function`)
    }
  }

  // A class with the two functions can have fields of its own.
  if (isPlainObject(options)) {
    checkSettings("createAuthDatabase", options, optionNames)
  }

  checkSwitch("plural in createAuthDatabase", plural)
  checkSwitch("camelCase in createAuthDatabase", camelCase)

  // Any other would run as SQLite.
  if (dialect !== "sqlite" && dialect !== "postgresql") {
    throw new Error("dialect in createAuthDatabase must be sqlite or postgresql")
  }

  return new AuthDatabase(options, dialect, { plural, camelCase }, id)
}

// Postgres undoes a transaction that changes the same row as another one, or that waits for one
// that is waiting for it, and expects a retry.
async function retryConflicts<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code

      if (attempt === 5 || (code !== "40001" && code !== "40P01")) {
        throw error
      }
    }
  }
}

async function withConstraintError<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const sanitized = stripErrorParams(error)

    // Postgres can have its messages in another language, but the codes stay the same. SQLite only has messages.
    if (
      sanitized instanceof Error &&
      (["23505", "23503"].includes((sanitized as { code?: unknown }).code as string) ||
        /UNIQUE constraint failed|FOREIGN KEY constraint failed|violates unique constraint|violates foreign key constraint/.test(
          sanitized.message
        ))
    ) {
      throw new DatabaseConstraintError(sanitized.message, { cause: sanitized })
    }

    throw sanitized
  }
}
