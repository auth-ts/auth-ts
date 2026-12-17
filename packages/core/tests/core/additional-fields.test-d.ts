import { describe, expectTypeOf, it } from "vitest"
import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthInsert,
  AuthOrderBy,
  AuthRow,
  AuthSession,
  AuthUser,
  AuthWhere,
  UserPasswordFields
} from "../../src/core/auth-database"
import type { WithUserFields } from "../../src/core/create-auth"
import { createAuth } from "../../src/core/create-auth"
import { createMemoryDatabase } from "../../src/lib/memory-database"

// Never executed — vitest typechecks this file and runs nothing in it — so the
// options only have to satisfy the types.
const base = {
  email: { sendCode: () => {} },
  jwt: { privateKey: "unused" }
}

const additionalFields = {
  plan: "string",
  seats: "number",
  betaOptIn: "boolean"
} satisfies AdditionalFieldsSchema

type Declared = typeof additionalFields

describe("AuthUser carries the declared fields", () => {
  it("types each field from its declaration: optional and nullable on the way out", () => {
    expectTypeOf<AuthUser<Declared>["plan"]>().toEqualTypeOf<
      string | null | undefined
    >()
    expectTypeOf<AuthUser<Declared>["seats"]>().toEqualTypeOf<
      number | null | undefined
    >()
    expectTypeOf<AuthUser<Declared>["betaOptIn"]>().toEqualTypeOf<
      boolean | null | undefined
    >()
    // The core fields are untouched.
    expectTypeOf<AuthUser<Declared>["id"]>().toEqualTypeOf<string>()
  })

  it("types them optional and never null on the way in", () => {
    expectTypeOf<AuthInsert<"date", Declared, "users">["plan"]>().toEqualTypeOf<
      string | undefined
    >()
    expectTypeOf<
      AuthInsert<"date", Declared, "users">["seats"]
    >().toEqualTypeOf<number | undefined>()
    // `id` is optional on the way in, because the store fills it unless
    // `generateId` is configured — and required on the way out, because by then
    // it exists.
    expectTypeOf<AuthInsert<"date", Declared, "users">["id"]>().toEqualTypeOf<
      string | undefined
    >()
    expectTypeOf<AuthRow<"date", Declared, "users">>().toEqualTypeOf<
      AuthUser<Declared> & UserPasswordFields
    >()
  })

  it("leaves the bare row an open map, because a select * returns your columns", () => {
    // No schema in scope — the client, a bare adapter — so the row admits
    // anything beside the core fields, and says nothing about what it is.
    expectTypeOf<AuthUser["plan"]>().toEqualTypeOf<unknown>()
    // Core's own columns keep their types even in the open map.
    expectTypeOf<AuthUser["createdAt"]>().toEqualTypeOf<Date>()
    expectTypeOf<AuthUser["type"]>().toEqualTypeOf<"guest" | "user" | "admin">()
    // A row with extra columns of any type is a bare AuthUser.
    const row = {
      id: "1",
      type: "user" as const,
      createdAt: new Date(),
      updatedAt: new Date(),
      plan: "pro"
    }
    expectTypeOf(row).toMatchTypeOf<AuthUser>()
  })
})

describe("the table types the four functions take", () => {
  /** A schema whose one declared field is deliberately not a string. */
  type Numeric = { plan: "number" }

  const usersWhere = (where: AuthWhere<"date", Numeric, "users">) => where
  const sessionsWhere = (where: AuthWhere<"date", Numeric, "sessions">) => where
  const usersOrder = (orderBy: AuthOrderBy<Declared, "users">) => orderBy

  it("allows null only for the guest merge condition", () => {
    expectTypeOf(
      usersWhere({ primaryUserId: { eq: null } }).primaryUserId
    ).toEqualTypeOf<{ eq: string | null } | undefined>()
    usersWhere({ primaryUserId: { eq: "account-id" } })
    // @ts-expect-error identifiers MUST NOT match null
    usersWhere({ phoneNumber: { eq: null } })
    // @ts-expect-error additional fields MUST NOT match null
    usersWhere({ plan: { eq: null } })
    // @ts-expect-error timestamps MUST NOT match null
    sessionsWhere({ updatedAt: { eq: null } })
  })

  it("queries a declared field at its declared type", () => {
    expectTypeOf(usersWhere({ plan: { eq: 3 } }).plan).toEqualTypeOf<
      { eq: number } | undefined
    >()
    // Core fields query the same way.
    usersWhere({
      emailAddress: { eq: "ada@example.com" },
      type: { eq: "guest" }
    })

    // @ts-expect-error a nullable column is still never queried for null
    usersWhere({ emailAddress: { eq: null } })

    // @ts-expect-error plan is declared a number, so a string cannot match it
    usersWhere({ plan: { eq: "pro" } })
    // @ts-expect-error nothing declares `tier`, so nothing can query it
    usersWhere({ tier: { eq: 1 } })
    // @ts-expect-error a condition names its operator
    usersWhere({ emailAddress: "ada@example.com" })
    // @ts-expect-error a condition with no operator is not one
    usersWhere({ emailAddress: {} })
  })

  it("takes a range on the timestamps, and on nothing else", () => {
    expectTypeOf(
      sessionsWhere({ updatedAt: { gt: new Date() } })
    ).toEqualTypeOf<AuthWhere<"date", Numeric, "sessions">>()
    sessionsWhere({ createdAt: { eq: new Date() } })
    sessionsWhere({ createdAt: { gt: new Date(), lt: new Date() } })
    // @ts-expect-error a bound has to be given
    sessionsWhere({ updatedAt: {} })

    // @ts-expect-error a text column compares for equality only
    sessionsWhere({ secretHash: { gt: "0" } })
    // @ts-expect-error a declared field is not a timestamp either
    usersWhere({ plan: { gt: 3 } })
  })

  it("orders by a declared column, in a named direction", () => {
    usersOrder({ id: "asc" })
    // An optional column is still a key to sort on.
    usersOrder({ plan: "desc" })

    // @ts-expect-error an ordering has to name a column
    usersOrder({})
    // @ts-expect-error nothing declares `tier`, so nothing can sort on it
    usersOrder({ tier: "asc" })
    // @ts-expect-error a direction is one of two words
    usersOrder({ id: "ascending" })

    // A second key is not rejected, and that is deliberate: stating it in the
    // type costs every implementation the direction's own type, since
    // `Object.entries` then widens it to `any`. Core passes one key.
    usersOrder({ id: "asc", emailAddress: "desc" })
  })
})

describe("AuthDatabase measures the schema it is typed with", () => {
  it("takes a bare implementation as any server's store", () => {
    // No schema declared, so nothing is claimed about the columns and every
    // server accepts it — including one that declares fields of its own.
    const bare: AuthDatabase = createMemoryDatabase()
    const declared: AuthDatabase<{ plan: "number" }> = createMemoryDatabase()

    expectTypeOf(bare).toMatchTypeOf<AuthDatabase>()
    expectTypeOf(declared).toMatchTypeOf<AuthDatabase<{ plan: "number" }>>()
  })

  it("keeps two declared schemas apart, which is what __schema is for", () => {
    const stringly: AuthDatabase<{ plan: "string" }> = createMemoryDatabase()

    // Without the phantom member the schema would count as unused and these
    // two would be the same type, so a store that writes strings would satisfy
    // a server that declared numbers.
    // @ts-expect-error plan is a string there and a number here
    const numeric: AuthDatabase<{ plan: "number" }> = stringly
    expectTypeOf(numeric).toMatchTypeOf<AuthDatabase<{ plan: "number" }>>()
  })
})

describe("createAuth infers the schema and types everything it returns", () => {
  it("from user.additionalFields, with the adapter checked against it rather than inferred from it", async () => {
    const server = createAuth({
      ...base,
      database: createMemoryDatabase(),
      user: { additionalFields }
    })

    const user = await server.updateUser({
      headers: new Headers(),
      plan: "pro"
    })
    expectTypeOf(user.plan).toEqualTypeOf<string | null | undefined>()
    expectTypeOf(user.seats).toEqualTypeOf<number | null | undefined>()
    // Everything that is not a user passes through unchanged.
    expectTypeOf(user.createdAt).toEqualTypeOf<Date>()
  })

  it("refuses an adapter typed against a different schema", () => {
    const typed: AuthDatabase<{ plan: "number" }> = createMemoryDatabase()

    createAuth({
      ...base,
      // @ts-expect-error the adapter says plan is a number; the schema says string
      database: typed,
      user: { additionalFields: { plan: "string" } }
    })
  })

  it("accepts a bare adapter into a server that declares fields", () => {
    const bare: AuthDatabase = createMemoryDatabase()
    createAuth({ ...base, database: bare, user: { additionalFields } })
  })

  it("stays open when nothing is declared", async () => {
    const server = createAuth({ ...base, database: createMemoryDatabase() })
    const user = await server.updateUser({
      headers: new Headers(),
      anything: 1
    })
    expectTypeOf(user.anything).toEqualTypeOf<unknown>()
  })
})

describe("WithUserFields", () => {
  it("replaces users wherever they appear and leaves everything else alone", () => {
    type Typed = WithUserFields<
      { user: AuthUser; session: AuthSession },
      Declared
    >
    expectTypeOf<Typed["user"]["plan"]>().toEqualTypeOf<
      string | null | undefined
    >()
    expectTypeOf<Typed["session"]["createdAt"]>().toEqualTypeOf<Date>()

    expectTypeOf<WithUserFields<AuthUser[], Declared>>().toEqualTypeOf<
      AuthUser<Declared>[]
    >()
    expectTypeOf<
      WithUserFields<AuthUser | null, Declared>
    >().toEqualTypeOf<AuthUser<Declared> | null>()
  })
})
