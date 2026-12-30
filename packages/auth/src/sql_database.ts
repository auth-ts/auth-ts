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
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  type SQLDetails,
  sqlDetails,
  type SQLNames
} from "./database_names"
import {
  compileStep,
  getColumnName,
  getTableName,
  type SQLStatement,
  toDialectStatement
} from "./database_statements"
import { stripErrorParams } from "./error_redaction"
import { hasWebauthnUserHandles, type IdColumns, type IdOption, resolveIds } from "./ids"

export interface SQLDriver {
  /** Returns the rows, each with its values in the order of the columns. */
  query(statement: string, params: unknown[]): Promise<unknown[][]>
  /** Runs the statements in order, and undoes all of them if one fails. Returns the rows of each. */
  transaction(statements: SQLStatement[]): Promise<unknown[][][]>
}

/** The settings that Drizzle and your own SQL functions have in common. */
export interface SQLSettings extends SQLNames {
  /**
   * Who makes the IDs: `"integer"`, `"uuid"` or your own function, for every table or for each.
   * Random strings by default. Generate the tables again before you use another one.
   */
  id?: IdOption
}

/** What `drizzleAdapter` and `sqlAdapter` return. */
export class SQLDatabase implements DatabaseAdapter {
  public readonly id: IdOption | undefined
  public readonly makesUserIds: boolean
  private driver: SQLDriver
  private dialect: Dialect
  private names: SQLNames
  private ids: IdColumns

  constructor(
    driver: SQLDriver,
    dialect: Dialect,
    { id, plural = false, camelCase = false }: SQLSettings
  ) {
    this.driver = driver
    this.dialect = dialect
    this.names = { plural, camelCase }
    this.id = id
    this.ids = resolveIds(id, dialect)
    this.makesUserIds = hasWebauthnUserHandles(this.ids)
    const details: SQLDetails = { dialect, names: this.names }
    Object.assign(this, { [sqlDetails]: details })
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

    const query = () =>
      this.driver.query(toDialectStatement(statement, this.dialect, this.names), params)

    const isWrite = "insert" in step || "update" in step || "delete" in step
    const rows = await withConstraintError(isWrite ? () => retryConflicts(query) : query)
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

// Postgres undoes a transaction that changes the same row as another one, or that waits for one
// that is waiting for it, and expects a retry. A single write is a transaction too. With these codes
// nothing was saved. After any other error, such as a lost connection, it could have been.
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
