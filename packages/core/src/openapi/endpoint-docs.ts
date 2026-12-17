import type {
  ComponentName,
  ComponentResponseName,
  DeclaredFields,
  JsonSchema,
  ObjectSchemaFor
} from "./json-schema"

/** Operation groups, in reading order. */
export type EndpointTag =
  "Sign in" | "Session" | "User" | "Users" | "Identities" | "Discovery"

/** The credential an operation reads. */
export type EndpointAuth = "bearer" | "cookie" | "session" | "none"

/** One documented response. */
export interface EndpointResponse {
  description: string
  schema?: JsonSchema | ComponentName
  setsCookie?:
    | "refresh"
    | "renewed"
    | "signedOut"
    | "hint"
    | "accounts"
    | "state"
    | "flow"
    | "cleared"
  redirect?: true
  contentType?: "text/html"
}

/** How one endpoint appears in OpenAPI. */
export interface EndpointDocs<
  Input,
  PathParam extends keyof Input & string = never
> {
  description?: string
  tag: EndpointTag
  auth: EndpointAuth
  params?: { [K in PathParam]: string }
  query?: Record<string, JsonSchema>
  headers?: Record<string, { description: string; schema: JsonSchema }>
  additionalFields?: "nested" | "flat"
  // Omit over an index signature enforces nothing.
  body?: ObjectSchemaFor<
    Omit<
      DeclaredFields<Input>,
      PathParam | "headers" | "token" | "requestURL" | "additionalFields"
    >
  >
  /** The builder adds 405, 429 and 500. */
  responses: Partial<Record<number, EndpointResponse | ComponentResponseName>>
}

/** Spelled out: no `EndpointDocs` argument fits all. */
export interface AnyEndpointDocs {
  description?: string
  tag: EndpointTag
  auth: EndpointAuth
  params?: Record<string, string>
  query?: Record<string, JsonSchema>
  headers?: Record<string, { description: string; schema: JsonSchema }>
  additionalFields?: "nested" | "flat"
  body?: JsonSchema
  responses: Partial<Record<number, EndpointResponse | ComponentResponseName>>
}
