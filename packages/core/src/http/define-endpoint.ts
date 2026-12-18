import type { AuthInternals } from "../core/auth-internals"
import type { EndpointRequirement } from "./endpoint-requirement"

/** HTTP methods the endpoint table uses. */
export type EndpointMethod = "GET" | "POST" | "DELETE"

/** What an endpoint's `run` returns. */
export interface EndpointResult<Data> {
  data: Data
  status?: number
  headers?: Headers
  /** Sent instead of JSON; set `content-type` too. */
  body?: string
}

/** What `parse` is given. */
export interface ParseContext {
  request: Request
  params: Record<string, string>
  internals: AuthInternals
}

/** One endpoint: logic plus its HTTP route. */
export interface EndpointDefinition<Input, Data> {
  method: EndpointMethod
  /** Under `basePath`; `$param` marks a dynamic segment. */
  path: string
  /** When unmet, the route answers 404. */
  requires?: EndpointRequirement
  /** Also serves HEAD; GET must change nothing. */
  head?: true
  /** The only code that reads the body. */
  parse?: (context: ParseContext) => Promise<Input> | Input
  /** Never sees a `Request`, so callable in-process. */
  run: (internals: AuthInternals, input: Input) => Promise<EndpointResult<Data>>
}

/** Declares an endpoint; identity at runtime. */
export function defineEndpoint<Input, Data>(
  definition: EndpointDefinition<Input, Data>
) {
  return definition
}

/** Spelled out: one generic fails variance. */
export interface AnyEndpoint {
  method: EndpointMethod
  path: string
  requires?: EndpointRequirement
  head?: true
  parse?: (context: ParseContext) => Promise<unknown> | unknown
  run: (
    internals: AuthInternals,
    input: never
  ) => Promise<EndpointResult<unknown>>
}
