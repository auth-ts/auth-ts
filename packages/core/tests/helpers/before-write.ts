import type { AuthDatabase, AuthWrite } from "../../src/core/auth-database"

type Hook = (write: AuthWrite, inTransaction: boolean) => unknown

const hooks = new WeakMap<AuthDatabase, Hook | undefined>()

// Core captures transaction, so install before createAuth.
export function beforeWrite(db: AuthDatabase, hook?: Hook) {
  if (!hooks.has(db)) {
    const run = <T>(
      writes: AuthWrite[],
      inTransaction: boolean,
      write: () => Promise<T>
    ) => {
      const current = hooks.get(db)
      if (!current) return write()

      return (async () => {
        for (const step of writes) await current(step, inTransaction)
        return write()
      })()
    }
    for (const method of ["insert", "update", "delete"] as const) {
      const write = db[method] as (input: never) => Promise<never>
      db[method] = ((input: never) =>
        run([{ [method]: input } as never], false, () =>
          write.call(db, input)
        )) as never
    }
    const { transaction } = db
    if (transaction) {
      db.transaction = (writes) =>
        run(writes, true, () => transaction.call(db, writes))
    }
    hooks.set(db, undefined)
  }
  if (hook) hooks.set(db, hook)

  return () => void hooks.set(db, undefined)
}
