/** A user's type. Core writes only `guest` and `user`; `admin` is yours to set. */
export type UserType = "guest" | "user" | "admin"

/** The primitive types an additional field may hold. */
export type AdditionalFieldType = "string" | "number" | "boolean"

/** Declared additional fields, e.g. `{ theme: "string" }`. Validates requests and types {@link AuthUser}. */
export type AdditionalFieldsSchema = Record<string, AdditionalFieldType>

/** The TypeScript type a declared field type stands for. */
export type AdditionalFieldValue<T extends AdditionalFieldType> =
  T extends "string" ? string : T extends "number" ? number : boolean

/** Declared fields as read from your table: optional and nullable. Open when no keys are known. */
export type AdditionalFields<S extends AdditionalFieldsSchema> =
  string extends keyof S
    ? { [field: string]: unknown }
    : { [K in keyof S]?: AdditionalFieldValue<S[K]> | null }

/** Declared fields as core writes them: optional, never null. Open when no keys are known. */
export type AdditionalFieldsInput<S extends AdditionalFieldsSchema> =
  string extends keyof S
    ? { [field: string]: unknown }
    : { [K in keyof S]?: AdditionalFieldValue<S[K]> }

/** The user columns core owns. Your `additionalFields` sit beside them. */
export interface CoreUserFields {
  /** Primary key. */
  id: string
  /** Unique when present. Null for guests. */
  email?: string | null
  /** E.164. Unique when present. Null for guests. */
  phoneNumber?: string | null
  /** Lowercase. Unique when present. Signs in with the password. */
  username?: string | null
  /** The username as typed. Lowercases to `username`. */
  displayUsername?: string | null
  /** Display name. */
  name?: string | null
  /** An avatar URL, data URI or storage key. Core never reads it. */
  image?: string | null
  /** `guest`, `user` or `admin`. Core writes only the first two. */
  type: UserType
  /** On a guest who signed in to an existing account, that account's id. */
  primaryUserId?: string | null
  /** Written by core on insert. */
  createdAt: Date
  /** Written by core on every write. */
  updatedAt: Date
}

/** A user row: the core columns plus your `additionalFields`. Returned to the browser. */
export type AuthUser<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = CoreUserFields & AdditionalFields<S>

/** A session row. The token is `id.secret`; only `sha256` of the secret is stored. */
export interface AuthSession {
  /** Primary key, and the token's `sid` claim. */
  id: string
  /** The user signed in. */
  userId: string
  /** SHA-256 of the token's secret, as hex. */
  secretHash: string
  /** The browser that signed in. */
  userAgent?: string | null
  /** The client IP at sign-in. */
  ipAddress?: string | null
  /** `otp`, `sms`, `pwd`, `pop`, `fed` or `anonymous`. */
  amr?: string[] | null
  /** When the session was created. Never updated. */
  createdAt: Date
  /** When the session was last used, to the hour. */
  updatedAt: Date
}

/** Which flow a verifications row belongs to. */
export type VerifyingAction =
  | "signup"
  | "email_code_signin"
  | "phone_code_signin"
  | "passkey_signin_attempt"
  | "email_address_update"
  | "phone_number_update"
  | "account_deletion"
  | "session_revocation"
  | "passkey_registration"
  | "passkey_deletion"
  | "provider_connection"
  | "identity_deletion"
  | "password_update"
  | "username_update"
  | "password_reset"

/** One flow's session. The token is `id.secret`. */
export interface AuthVerification {
  /** Primary key, and the token's id. */
  id: string
  /** SHA-256 of the token's secret, as hex. */
  secretHash: string | null
  /** The user the flow belongs to. */
  userId: string | null
  /** The session that started the flow. */
  sessionId: string | null
  /** The code under `hash`, as hex. */
  codeHash: string | null
  /** That hash's salt, as hex. */
  codeSalt: string | null
  /** Set once the code or check passes. */
  identityVerified: boolean
  /** The flow, or the action checked. */
  verifyingAction: VerifyingAction
  /** On an identity check, its action row. */
  verifyingActionId: string | null
  /** The address the code went to. */
  email: string | null
  /** The number the code went to. */
  phoneNumber: string | null
  /** A passkey sign-in's challenge, as base64url. */
  challenge: string | null
  /** An identity check's passkey challenge, as base64url. */
  passkeyVerificationChallenge: string | null
  /** A registration's credential id, as base64url. */
  passkeyWebauthnCredentialId: string | null
  /** That passkey's COSE public key, as base64url. */
  passkeyCosePublicKey: string | null
  /** That passkey's AAGUID, as base64url. */
  passkeyWebauthnAuthenticatorId: string | null
  /** The passkey being deleted. */
  passkeyId: string | null
  /** Written by core on insert. */
  createdAt: Date
  /** Written by core on every write. */
  updatedAt: Date
}

/** A registered passkey. Binary values are base64url. */
export interface AuthPasskey {
  /** Primary key. */
  id: string
  /** The user it signs in. */
  userId: string
  /** The WebAuthn credential id. Unique. */
  webauthnCredentialId: string
  /** The authenticator's AAGUID. */
  webauthnAuthenticatorId: string
  /** The COSE public key signatures verify against. */
  cosePublicKey: string
  /** The name the user gave it. */
  name: string
  /** Written by core on insert. */
  createdAt: Date
  /** Written by core on every write. */
  updatedAt: Date
}

/** One rate-limit token bucket. */
export interface AuthRateLimit {
  /** Primary key. */
  id: string
  /** The bucket, e.g. `guess:<address>` or `request:<ip>`. */
  key: string
  /** Tokens left. */
  tokenCount: number
  /** When the last token was refilled. */
  lastRefilledAt: Date
  /** Written by core on insert. */
  createdAt: Date
  /** Written by core on every write. */
  updatedAt: Date
}

/** A connected provider account, or a password. */
export interface AuthIdentity {
  /** Primary key. */
  id: string
  /** The user it belongs to. */
  userId: string
  /** `github`, `google` or `password`. */
  provider: string
  /** The provider's stable id: GitHub's numeric id, Google's `sub`. */
  providerUserId: string
  /** A display name for the account. */
  label?: string | null
  /** The scopes granted, space-separated. */
  scope?: string | null
  /** Provider access token, encrypted with `AUTH_SECRET`. */
  accessToken?: string | null
  /** When `accessToken` expires. */
  accessTokenExpiresAt?: Date | null
  /** Provider refresh token, encrypted with `AUTH_SECRET`. */
  refreshToken?: string | null
  /** When `refreshToken` expires, if the provider says. */
  refreshTokenExpiresAt?: Date | null
  /** A password's `<algorithm>$<parameters>$<hex>` hash. Never returned. */
  passwordHash?: string | null
  /** That hash's salt, as hex. Never returned. */
  passwordSalt?: string | null
  /** Written by core on insert. */
  createdAt: Date
  /** Written by core on every write. */
  updatedAt: Date
}

/** The tables core reads and writes. */
export const authTables = [
  "users",
  "sessions",
  "verifications",
  "passkeys",
  "rateLimits",
  "identities"
] as const

/** One of {@link authTables}. */
export type AuthTable = (typeof authTables)[number]

/** Table name → the row it holds. Your declared fields ride flat on `users`. */
export interface AuthTables<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> {
  users: AuthUser<S>
  sessions: AuthSession
  verifications: AuthVerification
  passkeys: AuthPasskey
  rateLimits: AuthRateLimit
  identities: AuthIdentity
}

/**
 * How your store holds a timestamp. With `"string"`, {@link defineAuthDatabase} converts ISO 8601 strings to and from `Date`.
 * Types that carry a timestamp take the mode first, e.g. `AuthWhere<"string">`.
 */
export type AuthTimestampMode = "date" | "string"

type StoredValue<V> = V extends Date
  ? string
  : V extends object
    ? { [K in keyof V]: StoredValue<V[K]> }
    : V

type Stored<M extends AuthTimestampMode, T> = M extends "date"
  ? T
  : StoredValue<T>

/** A row of `T`, with your declared fields where they apply. */
export type AuthRow<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema,
  T extends AuthTable = AuthTable
> = Stored<M, AuthTables<S>[T]>

/** The operators a condition may name. */
export type AuthDatabaseOperator = "eq" | "lt" | "gt"

/** `{ eq }` on any column; `{ lt }`, `{ gt }`, or both on `createdAt` and `updatedAt`. Bounds are exclusive. */
export type AuthCondition<V> =
  { eq: V } | { lt: V } | { gt: V } | { lt: V; gt: V }

type NullableColumn<T extends AuthTable> = T extends "users"
  ? "name" | "image" | "primaryUserId"
  : T extends "verifications"
    ?
        | "email"
        | "phoneNumber"
        | "passkeyWebauthnCredentialId"
        | "passkeyCosePublicKey"
        | "passkeyWebauthnAuthenticatorId"
    : never

/** Conditions MUST match together; some permit null. */
export type AuthWhere<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema,
  T extends AuthTable = AuthTable
> = T extends AuthTable
  ? {
      // Drops index signatures; they make entries `any`.
      [K in keyof AuthRow<M, S, T> as string extends K ? never : K]?: K extends
        | "createdAt"
        | "updatedAt"
        ? AuthCondition<NonNullable<AuthRow<M, S, T>[K]>>
        : K extends NullableColumn<T>
          ? { eq: NonNullable<AuthRow<M, S, T>[K]> | null }
          : { eq: NonNullable<AuthRow<M, S, T>[K]> }
    }
  : never

/** Sort direction, per {@link AuthOrderBy}. */
export type AuthDirection = "asc" | "desc"

/**
 * `{ column: "asc" | "desc" }`. Core always passes exactly one key:
 * read it with `const [[column, direction]] = Object.entries(orderBy)`.
 */
export type AuthOrderBy<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema,
  T extends AuthTable = AuthTable
> = T extends AuthTable
  ? {
      [K in keyof AuthRow<"date", S, T>]-?: { [P in K]: AuthDirection }
    }[keyof AuthRow<"date", S, T>]
  : never

/**
 * A row as core writes it, with `null` written out. `id` is set only with `generateId`;
 * otherwise your column default fills it.
 */
export type AuthInsert<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema,
  T extends AuthTable = AuthTable
> = T extends "users"
  ? Stored<M, Omit<CoreUserFields, "id">> & {
      id?: string
    } & AdditionalFieldsInput<S>
  : Omit<AuthRow<M, S, T>, "id"> & { id?: string }

/** {@link AuthDatabase.select}'s input, as a union over tables. */
export type AuthSelectInput<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = {
  [K in AuthTable]: {
    table: K
    where: AuthWhere<M, S, K>
    limit: number
    orderBy: AuthOrderBy<S, K>
  }
}[AuthTable]

/** {@link AuthDatabase.insert}'s input, as a union over tables. */
export type AuthInsertInput<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = { [K in AuthTable]: { table: K; values: AuthInsert<M, S, K> } }[AuthTable]

/** {@link AuthDatabase.update}'s input, as a union over tables. */
export type AuthUpdateInput<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = {
  [K in AuthTable]: {
    table: K
    where: AuthWhere<M, S, K>
    values: Partial<AuthRow<M, S, K>>
  }
}[AuthTable]

/** {@link AuthDatabase.delete}'s input, as a union over tables. */
export type AuthDeleteInput<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = { [K in AuthTable]: { table: K; where: AuthWhere<M, S, K> } }[AuthTable]

/**
 * One write in {@link AuthDatabase.transaction}: the input `insert`, `update` or
 * `delete` takes, under that function's name, e.g. `{ delete: { table, where } }`.
 */
export type AuthWrite<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> =
  | { insert: AuthInsertInput<M, S> }
  | { update: AuthUpdateInput<M, S> }
  | { delete: AuthDeleteInput<M, S> }

/** What one {@link AuthWrite} resolves to: `insert`'s row, or the rows `update` or `delete` returns. */
export type AuthWriteResult<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = AuthRow<M, S> | AuthRow<M, S>[] | undefined

/** The four functions that read and write your tables, and an optional fifth. */
export interface AuthDatabase<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> {
  /**
   * Reads rows matching `where`, ordered and capped.
   * @remarks `({ table, where, limit, orderBy }) => Promise<Row[]>`
   */
  select<T extends AuthTable>(input: {
    table: T
    where: AuthWhere<"date", S, T>
    limit: number
    orderBy: AuthOrderBy<S, T>
  }): Promise<AuthRow<"date", S, T>[]>

  /**
   * Inserts one row and returns it as stored. A unique violation must throw.
   * @remarks `({ table, values }) => Promise<Row | undefined>`
   */
  insert<T extends AuthTable>(input: {
    table: T
    values: AuthInsert<"date", S, T>
  }): Promise<AuthRow<"date", S, T> | undefined>

  /** Atomically updates matches and returns stored rows. */
  update<T extends AuthTable>(input: {
    table: T
    where: AuthWhere<"date", S, T>
    values: Partial<AuthRow<"date", S, T>>
  }): Promise<AuthRow<"date", S, T>[]>

  /**
   * Deletes every row matching `where` and returns them. Must be atomic.
   * @remarks `({ table, where }) => Promise<Row[]>`
   */
  delete<T extends AuthTable>(input: {
    table: T
    where: AuthWhere<"date", S, T>
  }): Promise<AuthRow<"date", S, T>[]>

  /**
   * Optional. Applies every write in order, or none, and resolves to each write's result.
   * If any write fails it MUST throw with nothing applied; a unique violation throws as in `insert`.
   * Leave it out when your database cannot run several writes atomically.
   * @remarks `(writes) => Promise<Result[]>`
   */
  transaction?(writes: AuthWrite[]): Promise<AuthWriteResult[]>

  /**
   * Makes `S` checked; a method for bivariance.
   * @internal
   */
  __schema?(schema: S): void
}

/** Types your `AuthDatabase` so it needs no casts. `timestamps: "string"` converts ISO strings. */
export function defineAuthDatabase<
  M extends AuthTimestampMode = "date",
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
>(implementation: {
  timestamps?: M
  select(input: AuthSelectInput<M, S>): Promise<AuthRow<M, S>[]>
  insert(input: AuthInsertInput<M, S>): Promise<AuthRow<M, S> | undefined>
  update(input: AuthUpdateInput<M, S>): Promise<AuthRow<M, S>[]>
  delete(input: AuthDeleteInput<M, S>): Promise<AuthRow<M, S>[]>
  transaction?(writes: AuthWrite<M, S>[]): Promise<AuthWriteResult<M, S>[]>
}): AuthDatabase<S> {
  if (implementation.timestamps !== "string") {
    return implementation as unknown as AuthDatabase<S>
  }

  type Input = Loose & { table: AuthTable }
  type Result = Loose | Loose[] | undefined
  const store = implementation as unknown as Record<
    "select" | "insert" | "update" | "delete",
    (input: Input) => Promise<Result>
  > & { transaction?(writes: Loose[]): Promise<Result[]> }
  const toStore = ({ table, where, values, ...rest }: Input) => ({
    ...rest,
    table,
    ...(where ? { where: mapTimestamps(table, where as Loose, stored) } : {}),
    ...(values ? { values: mapTimestamps(table, values as Loose, stored) } : {})
  })
  const load = (table: AuthTable, result: Result) =>
    Array.isArray(result)
      ? result.map((row) => mapTimestamps(table, row, loaded))
      : result && mapTimestamps(table, result, loaded)
  const call =
    (method: "select" | "insert" | "update" | "delete") => (input: Input) =>
      store[method](toStore(input)).then((result) => load(input.table, result))
  const { transaction } = store

  const database = {
    select: call("select"),
    insert: call("insert"),
    update: call("update"),
    delete: call("delete"),
    ...(transaction && {
      transaction: async (writes: Record<string, Input>[]) => {
        const inputs = writes.flatMap((write) => Object.entries(write))
        const results = await transaction.call(
          store,
          inputs.map(([method, input]) => ({ [method]: toStore(input) }))
        )

        return inputs.map(([, input], index) =>
          load(input.table, results[index])
        )
      }
    })
  }

  return database as unknown as AuthDatabase<S>
}

type Loose = Record<string, unknown>

const timestampColumns: Record<AuthTable, string[]> = {
  users: ["createdAt", "updatedAt"],
  sessions: ["createdAt", "updatedAt"],
  verifications: ["createdAt", "updatedAt"],
  passkeys: ["createdAt", "updatedAt"],
  rateLimits: ["createdAt", "updatedAt", "lastRefilledAt"],
  identities: [
    "createdAt",
    "updatedAt",
    "accessTokenExpiresAt",
    "refreshTokenExpiresAt"
  ]
}

const mapTimestamps = (
  table: AuthTable,
  record: Loose,
  map: (value: unknown) => unknown
) => {
  const mapped = { ...record }
  for (const column of timestampColumns[table]) {
    if (mapped[column] != null) mapped[column] = map(mapped[column])
  }
  return mapped
}

// Recurses: conditions wrap Dates in operators.
const stored = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString()
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value as Loose).map(([key, nested]) => [key, stored(nested)])
  )
}

const loaded = (value: unknown) =>
  typeof value === "string" ? new Date(value) : value
