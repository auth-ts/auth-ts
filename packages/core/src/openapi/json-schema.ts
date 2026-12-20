/** The JSON Schema keywords this library emits. */
export interface JsonSchema {
  type?:
    | "string"
    | "number"
    | "integer"
    | "boolean"
    | "object"
    | "array"
    | "null"
  description?: string
  enum?: readonly string[]
  format?: string
  properties?: Record<string, JsonSchema | ComponentName>
  required?: readonly string[]
  items?: JsonSchema | ComponentName
  additionalProperties?: boolean | JsonSchema
  example?: unknown
  $ref?: string
  oneOf?: readonly (JsonSchema | ComponentName)[]
}

/** Names of the shared component schemas. */
export type ComponentName =
  | "User"
  | "TokenResult"
  | "SignInResult"
  | "AuthorizeURL"
  | "ProviderToken"
  | "AuthError"

/** Names of the shared error responses. */
export type ComponentResponseName =
  | "Unauthenticated"
  | "NotFound"
  | "InvalidField"
  | "RateLimited"
  | "Forbidden"
  | "VerificationRequired"
  | "Conflict"
  | "GuestCannotReceiveCode"
  | "UnsupportedMediaType"
  | "PayloadTooLarge"
  | "MethodNotAllowed"
  | "InternalError"

/** `T` without its index signature. */
export type DeclaredFields<T> = {
  [K in keyof T as string extends K
    ? never
    : number extends K
      ? never
      : K]: T[K]
}

type RequiredKeys<T> = {
  [K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K
}[keyof T]

type PropertySchemaFor<V> = [V] extends [null]
  ? JsonSchema & { type: "null" }
  : null extends V
    ? JsonSchema & {
        oneOf: readonly [PropertySchemaFor<Exclude<V, null>>, { type: "null" }]
      }
    : [V] extends [string]
      ? JsonSchema & { type: "string" }
      : [V] extends [number]
        ? JsonSchema & { type: "number" | "integer" }
        : [V] extends [boolean]
          ? JsonSchema & { type: "boolean" }
          : [V] extends [Date]
            ? JsonSchema & { type: "string"; format: "date-time" }
            : [V] extends [readonly (infer I)[]]
              ? JsonSchema & { type: "array"; items: PropertySchemaFor<I> }
              : [V] extends [object]
                ? ObjectSchemaFor<V> | ComponentName
                : JsonSchema

/** `-?` forces a schema for every field. */
export type ObjectSchemaFor<T> = {
  type: "object"
  properties: {
    [K in keyof T]-?: unknown extends T[K]
      ? JsonSchema
      : PropertySchemaFor<Exclude<T[K], undefined>>
  }
  required?: ReadonlyArray<RequiredKeys<T> & string>
  additionalProperties?: boolean
  description?: string
}
