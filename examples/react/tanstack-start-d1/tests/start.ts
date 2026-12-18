import type * as Start from "@tanstack/react-start"
import { runWithStartContext } from "@tanstack/start-storage-context"

type Payload = { data: unknown; context: unknown; method: string }
type ServerFn = ((options?: object) => Promise<unknown>) & {
  __executeServer: (payload: Payload) => Promise<unknown>
}
type Builder = {
  middleware: (list: never) => Builder
  validator: (validator: never) => Builder
  handler: (
    send: (payload: Payload) => Promise<unknown>,
    handler: never
  ) => ServerFn
}

const startContext = {
  request: new Request("https://example.test/"),
  startOptions: {},
  contextAfterGlobalMiddlewares: {},
  executedRequestMiddlewares: new Set()
}

// Stands in for Start's compiled RPC
const compile = (builder: Builder): Builder =>
  Object.assign(Object.create(builder), {
    middleware: (list: never) => compile(builder.middleware(list)),
    validator: (validator: never) => compile(builder.validator(validator)),
    handler: (handler: never) => {
      const serverFn = builder.handler(
        ({ data, context, method }) =>
          serverFn.__executeServer(structuredClone({ data, context, method })),
        handler
      )

      return (options?: object) =>
        runWithStartContext(startContext as never, () => serverFn(options))
    }
  })

export const withServerFunctions = (start: typeof Start): typeof Start => ({
  ...start,
  createServerFn: ((options?: never) =>
    compile(
      start.createServerFn(options) as unknown as Builder
    )) as unknown as typeof start.createServerFn
})
