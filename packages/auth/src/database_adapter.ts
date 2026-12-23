/** Every record the library stores. Times are Unix seconds, except in `rateLimit`. Flags are 0 or 1. */
export interface DatabaseRecords {
  user: {
    id: string
    emailAddress: string | null
    phoneNumber: string | null
    username: string | null
    displayUsername: string | null
    name: string | null
    picture: string | null
    passwordHash: Uint8Array | null
    passwordSalt: Uint8Array | null
    twoFactorEnabled: number
    passkeyOnly: number
    createdAt: number
    updatedAt: number
  }
  session: {
    id: string
    userId: string
    secretHash: Uint8Array
    createdAt: number
    updatedAt: number
    expiresAt: number
    ipAddress: string | null
    ipCountry: string | null
    userAgent: string | null
  }
  verification: {
    id: string
    action: string
    targetId: string | null
    userId: string | null
    sessionId: string | null
    secretHash: Uint8Array | null
    createdAt: number
    expiresAt: number
    identityVerified: number
    identifier: string | null
    codeHash: Uint8Array | null
    codeSalt: Uint8Array | null
    passkeyVerificationChallenge: Uint8Array | null
    webauthnCredentialId: Uint8Array | null
    webauthnAuthenticatorId: Uint8Array | null
    cosePublicKey: Uint8Array | null
    totpKey: Uint8Array | null
    state: string | null
    codeVerifier: string | null
    redirectUrl: string | null
    errorUrl: string | null
  }
  passkey: {
    id: string
    userId: string
    webauthnCredentialId: Uint8Array
    webauthnAuthenticatorId: Uint8Array
    cosePublicKey: Uint8Array
    name: string
    createdAt: number
  }
  oauthAccount: {
    id: string
    userId: string
    provider: string
    providerUserId: string
    label: string
    accessToken: string
    refreshToken: string | null
    accessTokenExpiresAt: number | null
    refreshLockExpiresAt: number | null
    createdAt: number
  }
  twoFactor: {
    id: string
    userId: string
    method: string
    key: Uint8Array | null
    lastUsedTimeStep: number | null
    createdAt: number
  }
  recoveryCode: {
    id: string
    userId: string
    codeHash: Uint8Array
    createdAt: number
  }
  rateLimit: {
    key: string
    count: number
    /** Unix milliseconds. */
    lastRequest: number
  }
}

export type TableName = keyof DatabaseRecords
export type FieldName<K extends TableName> = Extract<keyof DatabaseRecords[K], string>

/** The value of a field in the parent record. Each input says which one that is. */
export interface ParentField {
  parent: { [K in TableName]: FieldName<K> }[TableName]
}

export function parent(field: ParentField["parent"]): ParentField {
  return { parent: field }
}

/**
 * A value has to be equal, and `null` means there is none. `not` and the comparisons only match a
 * field that has a value, so `{ not: null }` matches every one of them. With several in one
 * condition, each has to match. A field that isn't in the parent record matches nothing.
 */
export type Condition<V> =
  | V
  | ParentField
  | { not: V | ParentField }
  | { in: readonly NonNullable<V>[] }
  | (V extends number ? { lt: number } | { lte: number } | { gt: number } | { gte: number } : never)

/** Every field has to match, and at least one of `or`. */
export type Where<K extends TableName> = {
  [F in FieldName<K>]?: Condition<DatabaseRecords[K][F]>
} & { or?: readonly Where<K>[] }

/** Looks at other records. Their `where` can use `parent`. */
export type Check =
  | {
      [K in TableName]:
        | { exists: K; where: Where<K> }
        | { missing: K; where: Where<K> }
        | { count: K; where: Where<K>; lt: number }
    }[TableName]
  /** Every check in one of the groups has to pass. Without a group, it never does. */
  | { anyOf: readonly (readonly Check[])[] }

/** The one record with this ID, if it matches. */
export type Source = {
  [K in TableName]: { table: K; where: Where<K> & { id: string } }
}[Exclude<TableName, "rateLimit">]

export type Values<K extends TableName> = {
  [F in FieldName<K>]?: DatabaseRecords[K][F] | ParentField
}

/** `max` keeps the higher number. `increment` can be negative. */
export type Assignments<K extends TableName> = {
  [F in FieldName<K>]?:
    | DatabaseRecords[K][F]
    | (DatabaseRecords[K][F] extends number
        ? { max: number; increment?: never } | { increment: number; max?: never }
        : never)
}

export type Include = Record<
  string,
  { [K in TableName]: { table: K; where: Where<K>; select: readonly FieldName<K>[] } }[TableName]
>

export interface FindInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include
> {
  where: Where<K>
  /** The found record is the parent, here and in `include`. */
  when?: readonly Check[]
  select: S
  /** One related record each, or null. In `findMany`, no more than one can match. */
  include?: I
}

export interface FindOneInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include
> extends FindInput<K, S, I> {
  /** Fields in `where` that the database may not have. Then nothing matches. */
  optional?: readonly FieldName<K>[]
}

export interface FindManyInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include
> extends FindInput<K, S, I> {
  orderBy?: readonly (readonly [field: FieldName<K>, direction: "asc" | "desc"])[]
}

export interface CountInput<K extends TableName> {
  where: Where<K>
}

export interface InsertInput<K extends TableName> {
  /** Inserts nothing without this record. It is the parent. */
  from?: Source
  values: Values<K>
  when?: readonly Check[]
  /**
   * What changes when there already is a record with this ID or key. Only the first one that matches
   * that record applies, and nothing changes if none does.
   */
  onConflict?: readonly { where?: Where<K>; set: Assignments<K> }[]
}

export interface UpdateInput<K extends TableName> {
  /** Updates nothing without this record. It is the parent. */
  from?: Source
  where: Where<K>
  /** Without `from`, the updated record is the parent. */
  when?: readonly Check[]
  /** An empty one still writes the record, so other transactions that write it have to wait. */
  set: Assignments<K>
}

export interface DeleteInput<K extends TableName> {
  where: Where<K>
  /** The deleted record is the parent. */
  when?: readonly Check[]
  /** Also deletes what belongs to a verification. See `relatedVerificationActions`. */
  cascade?: K extends "verification" ? boolean : never
  /**
   * For any number of expired records. Leaves out the ones another transaction is writing instead of
   * waiting for it, and always returns 0.
   */
  cleanup?: boolean
}

export interface IncrementInput<K extends TableName> {
  where: Where<K>
  when?: readonly Check[]
  field: { [F in FieldName<K>]: DatabaseRecords[K][F] extends number ? F : never }[FieldName<K>]
  /** Can be negative. */
  by: number
  set?: Assignments<K>
}

export type ReadStep = {
  [K in TableName]:
    | ({ findOne: K } & FindInput<K, readonly FieldName<K>[], Include>)
    | ({ findMany: K } & FindManyInput<K, readonly FieldName<K>[], Include>)
    | ({ count: K } & CountInput<K>)
}[TableName]

export type WriteStep = {
  [K in TableName]:
    | ({ insert: K } & InsertInput<K>)
    | ({ update: K } & UpdateInput<K>)
    | ({ delete: K } & DeleteInput<K>)
}[TableName]

export type IncrementStep = {
  [K in TableName]: { increment: K } & IncrementInput<K>
}[TableName]

export type Step = ReadStep | WriteStep | IncrementStep

export type FoundRecord<K extends TableName, S extends readonly string[], I> = {
  [F in S[number] & FieldName<K>]: DatabaseRecords[K][F]
} & {
  [N in keyof I]: NonNullable<I[N]> extends {
    table: infer T extends TableName
    select: infer F extends readonly string[]
  }
    ? { [P in F[number] & FieldName<T>]: DatabaseRecords[T][P] } | null
    : never
}

type IncludeOf<S> = S extends { include: infer I } ? I : unknown

export type StepResult<S> = S extends {
  findOne: infer K extends TableName
  select: infer F extends readonly string[]
}
  ? FoundRecord<K, F, IncludeOf<S>> | null
  : S extends { findMany: infer K extends TableName; select: infer F extends readonly string[] }
    ? FoundRecord<K, F, IncludeOf<S>>[]
    : S extends { increment: TableName }
      ? number | null
      : number

export type StepResults<S extends readonly Step[]> = { -readonly [P in keyof S]: StepResult<S[P]> }

/**
 * Stores what the library saves. Every value in an input is defined, and every field in it exists.
 * `insert`, `update` and `delete` return how many records they inserted, matched or deleted. Each
 * call is atomic, and so is a transaction.
 */
export interface DatabaseAdapter {
  findOne<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include = Record<never, never>
  >(
    table: K,
    input: FindOneInput<K, S, I>
  ): Promise<FoundRecord<K, S, I> | null>
  findMany<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include = Record<never, never>
  >(
    table: K,
    input: FindManyInput<K, S, I>
  ): Promise<FoundRecord<K, S, I>[]>
  count<K extends TableName>(table: K, input: CountInput<K>): Promise<number>
  insert<K extends TableName>(table: K, input: InsertInput<K>): Promise<number>
  update<K extends TableName>(table: K, input: UpdateInput<K>): Promise<number>
  delete<K extends TableName>(table: K, input: DeleteInput<K>): Promise<number>
  /** For a single record. Returns the new value, or null if it doesn't match. */
  increment<K extends TableName>(table: K, input: IncrementInput<K>): Promise<number | null>
  /**
   * Runs the steps in order. Each one sees what the ones before it changed, and one that matches
   * nothing doesn't stop the others. An error undoes all of them. Transactions that write the same
   * record run one after the other, and the later one sees everything the earlier one changed.
   */
  transaction<const S extends readonly Step[]>(steps: S): Promise<StepResults<S>>
}

/** For a unique value that is already taken, or a user or session that doesn't exist. */
export class DatabaseConstraintError extends Error {}

/**
 * The verifications that belong to another one and are deleted with it. Their `targetId` is its ID.
 * With any other `action`, `targetId` is something else.
 */
export const relatedVerificationActions = [
  "identity_verification",
  "identity_verification_user_password",
  "identity_verification_email_code",
  "identity_verification_phone_code",
  "identity_verification_oauth",
  "phone_number_verification_code",
  "password_reset_two_factor",
  "two_factor_verification",
  "two_factor_verification_email_code",
  "two_factor_verification_phone_code",
  "two_factor_registration_email_code",
  "two_factor_registration_phone_code"
] as const
