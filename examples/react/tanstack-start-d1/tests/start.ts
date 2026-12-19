import { AsyncLocalStorage } from "node:async_hooks"
import type * as Start from "@tanstack/react-start"
import { createClientRpc } from "@tanstack/react-start/client-rpc"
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

// Start's per-request store, read by getRequestHeader
const EVENTS = Symbol.for("tanstack-start:event-storage")
const shared = globalThis as Record<symbol, unknown>
shared[EVENTS] ??= new AsyncLocalStorage()
const events = shared[EVENTS] as AsyncLocalStorage<{ request: Request }>

process.env.TSS_SERVER_FN_BASE ??= "/_serverFn/"

export const requests: Request[] = []

// Stands in for Start's compiled RPC
const compile = (builder: Builder): Builder =>
  Object.assign(Object.create(builder), {
    middleware: (list: never) => compile(builder.middleware(list)),
    validator: (validator: never) => compile(builder.validator(validator)),
    handler: (handler: never) => {
      const serverFn = builder.handler(async (payload) => {
        let result: unknown
        await createClientRpc("serverFn")({
          ...payload,
          fetch: async (url: string, init: RequestInit) => {
            const request = new Request(
              new URL(url, startContext.request.url),
              init
            )
            requests.push(request)
            result = await events.run({ request }, () =>
              runWithStartContext({ ...startContext, request } as never, () =>
                serverFn.__executeServer(
                  structuredClone({
                    data: payload.data,
                    context: payload.context,
                    method: payload.method
                  })
                )
              )
            )

            return new Response(null, {
              headers: { "x-tss-raw": "true" }
            })
          }
        })

        return result
      }, handler)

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
