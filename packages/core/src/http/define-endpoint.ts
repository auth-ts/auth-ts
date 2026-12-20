import type { AuthInternals } from "../core/auth-internals"
import type { EndpointRequirement } from "./endpoint-requirement"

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
  /** The action's `values`; empty for a route. */
  values: Record<string, unknown>
  /** The action called; empty for a route. */
  action: string
  /** A route's `$params`. */
  params: Record<string, string>
  internals: AuthInternals
}

/** Where an endpoint is served. */
export type EndpointMount =
  | {
      /** Its names in `POST /action`, one per channel. */
      action: string | readonly string[]
    }
  | {
      method: "GET"
      /** Under `basePath`; `$param` marks a dynamic segment. */
      path: string
      /** Also serves HEAD; GET must change nothing. */
      head?: true
    }

/** One endpoint: logic plus where it is served. */
export type EndpointDefinition<Input, Data> = EndpointMount & {
  /** When unmet, it answers as unknown. */
  requires?: EndpointRequirement
  /** The only code that reads the request. */
  parse?: (context: ParseContext) => Promise<Input> | Input
  /** Never sees a `Request`, so callable in-process. */
  run: (
    internals: AuthInternals,
    input: Input,
    action?: string
  ) => Promise<EndpointResult<Data>>
}

/** Declares an endpoint; identity at runtime. */
export function defineEndpoint<Input, Data>(
  definition: EndpointDefinition<Input, Data>
) {
  return definition
}

/** Spelled out: one generic fails variance. */
export type AnyEndpoint = EndpointMount & {
  requires?: EndpointRequirement
  parse?: (context: ParseContext) => Promise<unknown> | unknown
  run: (
    internals: AuthInternals,
    input: never,
    action?: string
  ) => Promise<EndpointResult<unknown>>
}
