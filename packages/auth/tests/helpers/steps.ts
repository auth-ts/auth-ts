import { vi } from "vitest"
import { AuthDatabase } from "../../src/database"
import type { Step, TableName } from "../../src/database_adapter"
import { compileStep } from "../../src/database_statements"

// Every method except `transaction` runs its step with `run`.
export const singleSteps = AuthDatabase.prototype as unknown as {
  run(step: Step): Promise<unknown>
}

export function getStatement(step: Step): string {
  return compileStep(step, "sqlite").statement
}

// What was sent to the database, one list for each round trip.
export function recordSteps() {
  const run = vi.spyOn(singleSteps, "run")
  const transaction = vi.spyOn(AuthDatabase.prototype, "transaction")

  return {
    getSingleSteps: (): Step[] => run.mock.calls.map(([step]) => step),
    getTransactions: (): (readonly Step[])[] => transaction.mock.calls.map(([steps]) => steps),
    clear(): void {
      run.mockClear()
      transaction.mockClear()
    },
    restore(): void {
      run.mockRestore()
      transaction.mockRestore()
    }
  }
}

// Runs once, right before the first round trip with a step that matches.
export function runBefore(
  matches: (step: Step) => boolean,
  callback: () => Promise<unknown>
): { hasRun(): boolean } {
  let hasRun = false
  const { run } = singleSteps
  const { transaction } = AuthDatabase.prototype

  const check = async (steps: readonly Step[]) => {
    if (!hasRun && steps.some(matches)) {
      hasRun = true
      await callback()
    }
  }

  vi.spyOn(singleSteps, "run").mockImplementation(async function (this: AuthDatabase, step) {
    await check([step])
    return await run.call(this as never, step)
  })

  vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementation(async function (
    this: AuthDatabase,
    steps
  ) {
    await check(steps)
    return await transaction.call(this, steps)
  })

  return { hasRun: () => hasRun }
}

export function isWrite(step: Step, table: TableName): boolean {
  return (
    ("insert" in step && step.insert === table) ||
    ("update" in step && step.update === table) ||
    ("delete" in step && step.delete === table) ||
    ("increment" in step && step.increment === table)
  )
}
