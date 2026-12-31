import type { IdOption, IdTable } from "./ids"

/**
 * Every record the library stores. A `Date` has to keep its milliseconds, in whatever way the database
 * stores it. An ID is always a string, also when the database stores a number.
 */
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
    twoFactorEnabled: boolean
    passkeyOnly: boolean
    createdAt: Date
    updatedAt: Date
  }
  session: {
    id: string
    userId: string
    secretHash: Uint8Array
    createdAt: Date
    updatedAt: Date
    expiresAt: Date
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
    createdAt: Date
    updatedAt: Date
    expiresAt: Date
    identityVerified: boolean
    identifier: string | null
    codeHash: Uint8Array | null
    codeSalt: Uint8Array | null
    passkeyVerificationChallenge: Uint8Array | null
    webauthnCredentialId: Uint8Array | null
    webauthnAuthenticatorId: Uint8Array | null
    cosePublicKey: Uint8Array | null
    backupEligible: boolean | null
    signCount: number | null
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
    /** Unique, like the credential ID. */
    cosePublicKey: Uint8Array
    /** Whether it can be synced to other devices. The authenticator decides it once. */
    backupEligible: boolean
    /** The last counter the authenticator sent, up to 32 bits. Always 0 if it doesn't count. */
    signCount: number
    /** Only stored when the database makes the user IDs. Otherwise passkeys have the user ID. */
    webauthnUserHandle: string | null
    name: string
    createdAt: Date
  }
  oauthAccount: {
    id: string
    userId: string
    provider: string
    providerUserId: string
    label: string
    accessToken: string
    refreshToken: string | null
    accessTokenExpiresAt: Date | null
    refreshLockExpiresAt: Date | null
    createdAt: Date
    updatedAt: Date
  }
  twoFactor: {
    id: string
    userId: string
    method: string
    key: Uint8Array | null
    lastUsedTimeStep: number | null
    createdAt: Date
  }
  recoveryCode: {
    id: string
    userId: string
    codeHash: Uint8Array
    createdAt: Date
  }
  rateLimit: {
    key: string
    count: number
    /** When everything is allowed again if nothing else is. A number, in Unix milliseconds. */
    resetAt: number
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
 * A field of the record that the step right before this one inserted, if it also matches `where`.
 * There is no value if that step inserted nothing, even if such a record exists, or an earlier step or
 * another transaction inserted one. Adapters only need it if the database makes the IDs of users,
 * also when it makes no others. It's the `id` of a user, or the `userId` of an account or a session,
 * whichever comes right before.
 */
export interface InsertedField {
  inserted: {
    [K in IdTable]: { table: K; field: FieldName<K>; where: Where<K, never> }
  }[IdTable]
}

export function inserted<K extends IdTable>(
  table: K,
  field: FieldName<K>,
  where: Where<K, never> = {}
): InsertedField {
  return { inserted: { table, field, where } } as InsertedField
}

/**
 * A value has to be equal, and `null` means there is none. Two dates are equal if they are the same
 * moment. `not` and the comparisons only match a field that has a value, so `{ not: null }` matches
 * every one of them. With several in one condition, each has to match. The parent record's table has
 * to have the field in `parent`.
 */
export type Condition<V, P = ParentField> =
  | V
  | P
  | { not: V | P }
  | { in: readonly NonNullable<V>[] }
  | (V extends number | Date ? { lt: V } | { lte: V } | { gt: V } | { gte: V } : never)

/**
 * What an account can require, each with an option of its own. A user without a value for one has
 * `false`, in a result and in a condition.
 */
export const userFlags = ["passkeyOnly", "twoFactorEnabled"] as const

export interface StepOptions {
  /**
   * The user flags that this app has no option for. Tables with fixed columns may not have them, so look
   * for the column every time: another app with the same database can add it at any moment. Any other
   * missing column has to be an error. A database without fixed columns can ignore this.
   */
  optionalFlags?: readonly (typeof userFlags)[number][]
}

/** Every field has to match, and at least one of `or`. `P` is `never` where there is no parent. */
export type Where<K extends TableName, P = ParentField> = {
  [F in FieldName<K>]?: Condition<DatabaseRecords[K][F], P>
} & { or?: readonly Where<K, P>[] }

/** Looks at other records. Their `where` can use `parent`, and `inserted` where they have to exist. */
export type Check =
  | {
      [K in TableName]:
        | { exists: K; where: Where<K, ParentField | InsertedField> }
        | { missing: K; where: Where<K> }
        | { count: K; where: Where<K>; lt: number }
    }[TableName]
  /** Every check in one of the groups has to pass. Without a group, it never does. */
  | { anyOf: readonly (readonly Check[])[] }

/** The one record that matches. No more than one can, because `where` has its ID or something unique. */
export type Source = {
  [K in IdTable]: { table: K; where: Where<K, never> }
}[IdTable]

/** Without an `id`, the database makes one. See `id` in `DatabaseAdapter`. */
export type Values<K extends TableName> = {
  [F in FieldName<K>]?: DatabaseRecords[K][F] | ParentField | InsertedField
}

/** `max` keeps the higher number or later date. `increment` can be negative. IDs and keys never change. */
export type Assignments<K extends TableName> = {
  [F in FieldName<K>]?: F extends (K extends "rateLimit" ? "key" : "id")
    ? never
    : | DatabaseRecords[K][F]
      | ParentField
      | (DatabaseRecords[K][F] extends number
          ? { max: number; increment?: never } | { increment: number; max?: never }
          : DatabaseRecords[K][F] extends Date
            ? { max: Date; increment?: never }
            : never)
}

export type Include = Record<
  string,
  { [K in TableName]: { table: K; where: Where<K>; select: readonly FieldName<K>[] } }[TableName]
>

export type FindInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include | undefined
> = StepOptions & {
  where: Where<K>
  /** The found record is the parent, here and in `include`. */
  when?: readonly Check[]
  select: S
} & (
    | (undefined extends I
        ? { include?: undefined }
        : {} extends I
          ? { include?: undefined }
          : never)
    | {
        /**
         * One related record each, or null. In `findMany`, no more than one can match. The result has
         * them next to the fields, so none has the name of a selected one.
         */
        include: I
      }
  )

export type FindOneInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include | undefined
> = FindInput<K, S, I>

export type FindManyInput<
  K extends TableName,
  S extends readonly FieldName<K>[],
  I extends Include | undefined
> = FindInput<K, S, I> & {
  orderBy?: readonly (readonly [field: FieldName<K>, direction: "asc" | "desc"])[]
}

export interface CountInput<K extends TableName> extends StepOptions {
  where: Where<K, never>
}

export interface InsertInput<K extends TableName> extends StepOptions {
  /** Inserts nothing without this record. It is the parent. */
  from?: Source
  /**
   * Without foreign keys, also write the user and the session it refers to. Otherwise another
   * transaction can delete one of them at the same moment. The same goes for the verification in
   * `from` when this is one too, because it belongs to that one.
   */
  values: Values<K>
  when?: readonly Check[]
  /**
   * What changes when there already is a record with this ID or key. Only the first one that matches
   * that record applies, and nothing changes if none does.
   */
  onConflict?: readonly { where?: Where<K, never>; set: ConflictAssignments<K> }[]
  /**
   * The unique fields that `onConflict` compares instead of the ID or key. Only `targetId` and
   * `action` of a verification. See `singletonVerificationActions`. It's there if the adapter's `id`
   * has a strategy for verifications. Without one, a code has a fixed ID, and only a transaction that
   * threw `DatabaseConstraintError` runs once more with it. That replaces a code from before the
   * strategy was removed.
   */
  conflictFields?: K extends "verification" ? readonly ["targetId", "action"] : never
}

type ConflictAssignments<K extends TableName> = {
  [F in keyof Assignments<K>]: Exclude<Assignments<K>[F], ParentField>
}

export interface UpdateInput<K extends TableName> extends StepOptions {
  /** Updates nothing without this record. It is the parent. */
  from?: Source
  where: Where<K>
  /** Without `from`, the updated record is the parent. */
  when?: readonly Check[]
  /**
   * An empty one still writes the record, so other transactions that write it have to wait. If the
   * database skips a write that changes nothing, also change a value of your own.
   */
  set: Assignments<K>
}

export type DeleteInput<K extends TableName> = StepOptions & {
  where: Where<K>
  /** The deleted record is the parent. */
  when?: readonly Check[]
} & (
    | {
        /** Also deletes what belongs to a verification. See `relatedVerificationActions`. */
        cascade?: K extends "verification" ? boolean : never
        cleanup?: never
      }
    | {
        /**
         * For any number of expired records. Leaves out the ones another transaction is writing
         * instead of waiting for it, and never counts them: `delete` returns 0. A transaction with only
         * these can delete in parts, and an error doesn't have to undo the finished ones. Next to other
         * steps it does, and the transaction can run again instead of leaving any out.
         */
        cleanup?: boolean
        cascade?: never
      }
  )

export type ReadStep = {
  [K in TableName]:
    | ({ findOne: K } & FindOneInput<K, readonly FieldName<K>[], Include>)
    | ({ findMany: K } & FindManyInput<K, readonly FieldName<K>[], Include>)
    | ({ count: K } & CountInput<K>)
}[TableName]

/**
 * With `count`, the result is the number that the method returns. Otherwise it is `undefined`, so the
 * database doesn't have to count.
 */
export type WriteResult = { result?: never } | { result: "count"; cleanup?: never }

/**
 * With `id`, the result is the ID of the inserted record, or `null` if it inserted nothing. A step with
 * `onConflict` can't ask for it, because it could be the ID of a record that was already there.
 */
export type InsertResult =
  | WriteResult
  | { result: "id"; onConflict?: never; conflictFields?: never }

export type InsertStep<K extends TableName> = { insert: K } & InsertInput<K> &
  (K extends IdTable ? InsertResult : WriteResult)
export type UpdateStep<K extends TableName> = { update: K } & UpdateInput<K> & WriteResult
export type DeleteStep<K extends TableName> = { delete: K } & DeleteInput<K> & WriteResult

export type WriteStep = {
  [K in TableName]: InsertStep<K> | UpdateStep<K> | DeleteStep<K>
}[TableName]

/** For a list of steps, so that it's clear which of the results are missing. */
export type SilentWriteStep = WriteStep & { result?: never }

export type Step = ReadStep | WriteStep

/** Whether the list always has the item. With several possible lists, it can be both. */
type Has<S, F> = S extends readonly [infer H, ...infer R]
  ? [H] extends [F]
    ? true
    : Has<R, F>
  : S extends readonly [...infer R, infer H]
    ? [H] extends [F]
      ? true
      : Has<R, F>
    : false

/** A field that may not be in the list is optional. */
export type SelectedFields<K extends TableName, S extends readonly string[]> = {
  [F in S[number] & FieldName<K> as false extends Has<S, F> ? never : F]: DatabaseRecords[K][F]
} & { [F in S[number] & FieldName<K>]?: DatabaseRecords[K][F] }

/** `undefined` where the types don't say whether the record was asked for. */
type RelatedRecords<I> = {
  [N in keyof I]:
    | (NonNullable<I[N]> extends {
        table: infer T extends TableName
        select: infer F extends readonly string[]
      }
        ? SelectedFields<T, F> | null
        : never)
    | ({} extends Pick<I, N> ? undefined : never)
}

export type FoundRecord<K extends TableName, S extends readonly string[], I> = SelectedFields<
  K,
  S
> &
  ([I] extends [undefined]
    ? unknown
    : undefined extends I
      ? Partial<RelatedRecords<NonNullable<I>>>
      : RelatedRecords<I>)

type IncludeOf<S> = S extends { include: infer I } ? I : unknown

type ResultOf<R> = R extends "count" ? number : R extends "id" ? string | null : undefined

export type StepResult<S> = S extends {
  findOne: infer K extends TableName
  select: infer F extends readonly string[]
}
  ? FoundRecord<K, F, IncludeOf<S>> | null
  : S extends { findMany: infer K extends TableName; select: infer F extends readonly string[] }
    ? FoundRecord<K, F, IncludeOf<S>>[]
    : S extends { count: TableName }
      ? number
      : "result" extends keyof S
        ? ResultOf<S["result"]>
        : undefined

export type StepResults<S extends readonly Step[]> = { -readonly [P in keyof S]: StepResult<S[P]> }

/**
 * Stores what the library saves. Every value in an input is defined, and every field in it exists.
 * `insert`, `update` and `delete` return how many records they inserted, matched or deleted. A record
 * that already has the new values still counts. Each call is atomic, and so is a transaction. Only a
 * `cleanup` can be saved in parts, and it always returns 0.
 */
export interface DatabaseAdapter {
  /**
   * Who makes the IDs. Random strings by default. With `"integer"`, the inserted record has no `id`,
   * and the database has to make one that it never uses again.
   */
  readonly id?: IdOption | undefined
  findOne<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include | undefined = Record<never, never>
  >(
    table: K,
    input: FindOneInput<K, S, I>
  ): Promise<FoundRecord<K, S, I> | null>
  findMany<
    K extends TableName,
    const S extends readonly FieldName<K>[],
    const I extends Include | undefined = Record<never, never>
  >(
    table: K,
    input: FindManyInput<K, S, I>
  ): Promise<FoundRecord<K, S, I>[]>
  count<K extends TableName>(table: K, input: CountInput<K>): Promise<number>
  insert<K extends TableName>(table: K, input: InsertInput<K>): Promise<number>
  update<K extends TableName>(table: K, input: UpdateInput<K>): Promise<number>
  delete<K extends TableName>(table: K, input: DeleteInput<K>): Promise<number>
  /**
   * Runs the steps in order. Each one sees what the ones before it changed, and one that matches
   * nothing doesn't stop the others. An error undoes all of them, unless every one is a `cleanup`.
   * Transactions that write the same record run one after the other, and the later one sees
   * everything the earlier one changed. There is one result for each step, in the same order. See
   * `WriteResult` for the writes.
   */
  transaction<const S extends readonly Step[]>(steps: S): Promise<StepResults<S>>
}

/** For a unique value that is already taken, or a user or session that doesn't exist. */
export class DatabaseConstraintError extends Error {
  public override name = "DatabaseConstraintError"
}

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

/**
 * A verification has at most one of each, so a new one replaces it. By default, both have the same ID.
 * With any other verification IDs, `targetId` and `action` are unique for these, and the first one keeps
 * its ID.
 */
export const singletonVerificationActions = [
  "identity_verification_user_password",
  "identity_verification_email_code",
  "identity_verification_phone_code",
  "identity_verification_oauth",
  "phone_number_verification_code",
  "password_reset_two_factor",
  "two_factor_verification_email_code",
  "two_factor_verification_phone_code",
  "two_factor_registration_email_code",
  "two_factor_registration_phone_code"
] as const
