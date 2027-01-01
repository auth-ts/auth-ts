import { expect, test } from "vitest"
import {
  type Check,
  type DatabaseAdapter,
  DatabaseConstraintError,
  parent,
  type Step,
  type Values,
  type Where
} from "../../src/adapters"
import { userFlags } from "../../src/database_adapter"
import { DatabaseLimit, DatabaseRefillLimit, Limit } from "../../src/ratelimit"
import { advanceTime, minute } from "./app"
import type { CreateTestDatabase, SchemaConfig, TestDatabase } from "./databases"
import { nameIds, toNamedId } from "./named_ids"

// Dates that are a millisecond apart, so no database can round them.
const at = (milliseconds: number) => new Date(milliseconds)
const bytes = (...values: number[]) => new Uint8Array(values)

type FlagOptions = Pick<Step, "optionalFlags">

/**
 * Has a condition on a flag everywhere the library can have one. For the users `a`, `b` and `c`, with the
 * session `1` for `a` and `2` for `b`.
 */
export function createFlagSteps(options: FlagOptions): Step[] {
  const passkeyOnly = { passkeyOnly: true }
  const orderBy = [["id", "asc"]] as const
  const user = { table: "user", where: { id: parent("userId") } } as const

  const steps: Step[] = [
    { findMany: "user", where: {}, select: ["id", ...userFlags], orderBy },
    { findMany: "user", where: passkeyOnly, select: ["id"] },
    { count: "user", where: { passkeyOnly: false } },
    { count: "user", where: { or: [passkeyOnly, { twoFactorEnabled: true }] } },
    {
      findMany: "user",
      where: {},
      when: [{ exists: "user", where: { id: parent("id"), twoFactorEnabled: true } }],
      select: ["id"]
    },
    {
      findMany: "session",
      where: {},
      select: ["id"],
      include: { user: { ...user, select: userFlags } },
      orderBy
    },
    // The name of a column alone could belong to any of these.
    {
      findMany: "session",
      where: {},
      select: ["id"],
      include: {
        passkeyOnlyUser: { table: "user", where: { ...user.where, ...passkeyOnly }, select: [] },
        user: { ...user, select: ["twoFactorEnabled"] }
      },
      orderBy
    },
    {
      update: "session",
      from: { table: "user", where: { id: "b", twoFactorEnabled: true } },
      where: { userId: parent("id") },
      set: { userAgent: "two-step" },
      result: "count"
    },
    {
      insert: "session",
      from: { table: "user", where: { id: "a", passkeyOnly: false } },
      values: {
        id: "3",
        userId: parent("id"),
        secretHash: bytes(3),
        createdAt: at(1),
        updatedAt: at(1),
        expiresAt: at(1)
      },
      when: [{ missing: "user", where: { id: "c", twoFactorEnabled: true } }],
      result: "count"
    },
    { update: "user", where: passkeyOnly, set: { name: "Ada" }, result: "count" },
    {
      delete: "session",
      where: { userId: "b" },
      when: [{ missing: "user", where: { id: "b", twoFactorEnabled: true } }],
      result: "count"
    },
    { delete: "user", where: { id: "c", passkeyOnly: false }, result: "count" }
  ]

  return steps.map((step) => ({ ...step, ...options }))
}

/** What the steps return, with the ID of the user that has each flag. */
export function getFlagResults(
  users: Record<(typeof userFlags)[number], string | null>
): unknown[] {
  const getFlags = (id: string) => ({
    passkeyOnly: users.passkeyOnly === id,
    twoFactorEnabled: users.twoFactorEnabled === id
  })

  const { passkeyOnly, twoFactorEnabled } = users
  const passkeyOnlyCount = passkeyOnly === null ? 0 : 1

  const sessions = [
    { id: "1", userId: "a" },
    { id: "2", userId: "b" }
  ]

  return [
    ["a", "b", "c"].map((id) => ({ id, ...getFlags(id) })),
    passkeyOnly === null ? [] : [{ id: passkeyOnly }],
    3 - passkeyOnlyCount,
    passkeyOnlyCount + (twoFactorEnabled === null ? 0 : 1),
    twoFactorEnabled === null ? [] : [{ id: twoFactorEnabled }],
    sessions.map(({ id, userId }) => ({ id, user: getFlags(userId) })),
    sessions.map(({ id, userId }) => ({
      id,
      passkeyOnlyUser: passkeyOnly === userId ? {} : null,
      user: { twoFactorEnabled: twoFactorEnabled === userId }
    })),
    twoFactorEnabled === "b" ? 1 : 0,
    passkeyOnly === "a" ? 0 : 1,
    passkeyOnlyCount,
    twoFactorEnabled === "b" ? 0 : 1,
    1
  ]
}

/** The columns of flags can be added and dropped while an app without the options is running. */
export function testFlagColumns(
  type: "BOOLEAN" | "INTEGER",
  createDatabase: CreateTestDatabase
): void {
  const config: SchemaConfig = {
    authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
    passkeyOnly: false,
    twoFactor: false,
    twoFactorTOTP: false,
    emailAddress: true,
    phoneNumber: false,
    username: false,
    ipCountry: false,
    rateLimitsInDatabase: false
  }

  const columns = [
    { flag: "passkeyOnly", column: "passkey_only", user: "a" },
    { flag: "twoFactorEnabled", column: "two_factor_enabled", user: "b" }
  ] as const

  test.each([
    { order: [0, 1], names: {} },
    { order: [1, 0], names: { plural: true, camelCase: true } }
  ] as const)("can be added and dropped while they're read ($order)", async ({ order, names }) => {
    const { database, ids, query, acceptOwnIds, close } = await createDatabase({
      ...config,
      ...names
    })

    const users: Record<string, string | null> = { passkeyOnly: null, twoFactorEnabled: null }
    const named = nameIds(database, ids.user.storage)
    const times = { createdAt: at(1), updatedAt: at(1) }

    // Each time from the start, on the same connection.
    async function check(): Promise<void> {
      await database.transaction([
        { delete: "session", where: {} },
        { delete: "user", where: {} }
      ])

      await named.transaction([
        ...["a", "b", "c"].map((id) => ({ insert: "user", values: { id, ...times } }) as const),
        ...["a", "b"].map(
          (userId, index) =>
            ({
              insert: "session",
              values: {
                id: String(index + 1),
                userId,
                secretHash: new Uint8Array([index]),
                ...times,
                expiresAt: at(1)
              }
            }) as const
        )
      ])

      for (const { flag, user } of columns) {
        if (users[flag] !== null) {
          await named.update("user", { where: { id: user }, set: { [flag]: true } })
        }
      }

      expect(
        await named.transaction(
          createFlagSteps({ optionalFlags: ["passkeyOnly", "twoFactorEnabled"] })
        )
      ).toStrictEqual(getFlagResults(users as Parameters<typeof getFlagResults>[0]))
    }

    try {
      await acceptOwnIds()
      await check()

      for (const index of order) {
        const { flag, column, user } = columns[index]
        const strict = { where: { [flag]: false }, select: [flag] }

        // An app with the option has to notice that a migration is missing.
        await expect(database.findMany("user", strict)).rejects.toThrow(
          /no such column|does not exist/
        )

        await query(`ALTER TABLE user ADD COLUMN ${column} ${type} NOT NULL DEFAULT FALSE`)
        users[flag] = user
        await check()
        expect(await database.findMany("user", strict)).toEqual([{ [flag]: false }])
      }

      for (const index of order) {
        const { flag, column } = columns[index]
        await query(`ALTER TABLE user DROP COLUMN ${column}`)
        users[flag] = null
        await check()
      }
    } finally {
      await close()
    }
  })
}

/** What every adapter has to do. `open` starts with an empty database that has every table. */
export function testAdapter(open: () => Promise<TestDatabase>): void {
  async function use(
    run: (database: DatabaseAdapter, toId: (name: string) => string) => Promise<void>
  ): Promise<void> {
    const { database, ids, acceptOwnIds, close } = await open()
    const { storage } = ids.user

    try {
      await acceptOwnIds()
      await run(nameIds(database, storage), (name) => toNamedId(name, storage))
    } finally {
      await close()
    }
  }

  const createUser = (id: string, values: Values<"user"> = {}): Step => ({
    insert: "user",
    values: { id, createdAt: at(1), updatedAt: at(1), ...values }
  })

  const createSession = (id: string, userId: string, expiresAt = at(100)): Step => ({
    insert: "session",
    values: { id, userId, secretHash: bytes(1), createdAt: at(1), updatedAt: at(1), expiresAt }
  })

  const createVerification = (
    id: string,
    action: string,
    values: Values<"verification"> = {}
  ): Step => ({
    insert: "verification",
    values: { id, action, createdAt: at(1), updatedAt: at(1), expiresAt: at(100), ...values }
  })

  async function getIds(
    database: DatabaseAdapter,
    table: "user" | "session" | "verification"
  ): Promise<string[]> {
    const records = await database.findMany(table, {
      where: {},
      select: ["id"],
      orderBy: [["id", "asc"]]
    })

    return records.map(({ id }) => id)
  }

  test("returns every kind of value as it was stored", () =>
    use(async (database) => {
      const accessTokenExpiresAt = at(2 ** 40 + 123)

      const values = {
        id: "a",
        userId: "user",
        provider: "acme",
        providerUserId: "1",
        label: "bytes:4142 'x' ?",
        accessToken: "",
        refreshToken: null,
        accessTokenExpiresAt,
        createdAt: at(0),
        updatedAt: at(1)
      }

      await database.transaction([
        createUser("user", { passwordHash: bytes(0, 255, 1), passwordSalt: null }),
        { insert: "oauthAccount", values }
      ])

      const { refreshLockExpiresAt, ...account } = (await database.findOne("oauthAccount", {
        where: { id: "a" },
        select: [
          "id",
          "userId",
          "provider",
          "providerUserId",
          "label",
          "accessToken",
          "refreshToken",
          "accessTokenExpiresAt",
          "refreshLockExpiresAt",
          "createdAt",
          "updatedAt"
        ]
      }))!

      expect(account).toEqual(values)
      expect(refreshLockExpiresAt).toBeNull()

      const user = await database.findOne("user", {
        where: { id: "user" },
        select: ["passwordHash", "passwordSalt", "twoFactorEnabled", "passkeyOnly"]
      })

      // Some drivers return a Buffer, which is one too.
      expect(user!.passwordHash).toBeInstanceOf(Uint8Array)

      expect({ ...user, passwordHash: Uint8Array.from(user!.passwordHash!) }).toEqual({
        passwordHash: bytes(0, 255, 1),
        passwordSalt: null,
        twoFactorEnabled: false,
        passkeyOnly: false
      })

      expect(await database.findOne("user", { where: { id: "nobody" }, select: ["id"] })).toBeNull()
    }))

  test("keeps every byte of the largest passkey, and compares all of them", () =>
    use(async (database) => {
      // The public key of ML-DSA-87.
      const cosePublicKey = Uint8Array.from({ length: 2602 }, (_, index) => index)

      const createPasskey = (id: string, key: Uint8Array): Step => ({
        insert: "passkey",
        values: {
          id,
          userId: "user",
          name: "Laptop",
          webauthnCredentialId: new TextEncoder().encode(id),
          webauthnAuthenticatorId: new Uint8Array(16),
          cosePublicKey: key,
          backupEligible: false,
          signCount: 0,
          createdAt: at(1)
        }
      })

      await database.transaction([createUser("user"), createPasskey("a", cosePublicKey)])

      await expect(database.transaction([createPasskey("b", cosePublicKey)])).rejects.toThrow(
        DatabaseConstraintError
      )

      const other = cosePublicKey.with(-1, 0)
      await database.transaction([createPasskey("b", other)])

      for (const [id, key] of [
        ["a", cosePublicKey],
        ["b", other]
      ] as const) {
        const passkey = await database.findOne("passkey", {
          where: { cosePublicKey: key },
          select: ["id", "cosePublicKey"]
        })

        expect(passkey!.id).toBe(id)
        expect(Uint8Array.from(passkey!.cosePublicKey)).toEqual(key)
      }
    }))

  test("matches conditions", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada", createdAt: at(1), passwordHash: bytes(1) }),
        createUser("b", { name: "Grace", createdAt: at(2), passwordHash: bytes(2) }),
        createUser("c", { createdAt: at(3) })
      ])

      const find = async (
        where: Parameters<typeof database.findMany<"user", ["id"]>>[1]["where"]
      ) =>
        (await database.findMany("user", { where, select: ["id"], orderBy: [["id", "asc"]] }))
          .map(({ id }) => id)
          .join("")

      expect(await find({})).toBe("abc")
      expect(await find({ name: "Ada" })).toBe("a")
      expect(await find({ name: null })).toBe("c")
      expect(await find({ name: { not: null } })).toBe("ab")
      // Nothing isn't another name.
      expect(await find({ name: { not: "Ada" } })).toBe("b")
      expect(await find({ id: { in: ["c", "a", "d"] } })).toBe("ac")
      expect(await find({ id: { in: [] } })).toBe("")
      expect(await find({ createdAt: { lt: at(2) } })).toBe("a")
      expect(await find({ createdAt: { lte: at(2) } })).toBe("ab")
      expect(await find({ createdAt: { gt: at(2) } })).toBe("c")
      expect(await find({ createdAt: { gte: at(2) } })).toBe("bc")
      expect(await find({ passwordHash: bytes(2) })).toBe("b")
      expect(await find({ createdAt: { gt: at(1), lt: at(3) } })).toBe("b")
      expect(await find({ createdAt: { not: at(2), in: [at(1), at(2), at(4)] } })).toBe("a")
      expect(await find({ createdAt: { gt: at(1) }, name: { not: null } })).toBe("b")
      expect(await find({ or: [{ name: "Ada" }, { name: null }] })).toBe("ac")

      expect(await find({ createdAt: { gt: at(1) }, or: [{ name: "Ada" }, { name: null }] })).toBe(
        "c"
      )

      expect(await find({ or: [{ createdAt: at(1), or: [{ id: "a" }, { id: "b" }] }] })).toBe("a")
      expect(await find({ or: [] })).toBe("")
      expect(await database.count("user", { where: { name: { not: null } } })).toBe(2)
      expect(await database.count("user", { where: { id: "d" } })).toBe(0)
    }))

  test("flags are booleans everywhere", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { twoFactorEnabled: true, passkeyOnly: false }),
        createUser("b", { twoFactorEnabled: false, passkeyOnly: true }),
        createUser("c"),
        createSession("1", "a"),
        createVerification("x", "account_deletion", { userId: "a", identityVerified: true }),
        createVerification("y", "account_deletion", { userId: "b", identityVerified: false }),
        createVerification("z", "account_deletion", { userId: "c" })
      ])

      const find = async (where: Where<"user">, when: readonly Check[] = []) =>
        (await database.findMany("user", { where, when, select: ["id"], orderBy: [["id", "asc"]] }))
          .map(({ id }) => id)
          .join("")

      expect(await find({ twoFactorEnabled: true })).toBe("a")
      expect(await find({ twoFactorEnabled: false })).toBe("bc")
      expect(await find({ twoFactorEnabled: { not: true } })).toBe("bc")
      expect(await find({ twoFactorEnabled: { not: false } })).toBe("a")
      expect(await find({ passkeyOnly: { in: [true] } })).toBe("b")
      expect(await find({ passkeyOnly: { in: [false, true] } })).toBe("abc")
      expect(await find({ or: [{ twoFactorEnabled: true }, { passkeyOnly: true }] })).toBe("ab")
      expect(await find({ twoFactorEnabled: parent("passkeyOnly") })).toBe("c")
      expect(await find({ twoFactorEnabled: { not: parent("passkeyOnly") } })).toBe("ab")
      expect(await database.count("user", { where: { passkeyOnly: false } })).toBe(2)

      const verified = { userId: parent("id"), identityVerified: true }
      expect(await find({}, [{ exists: "verification", where: verified }])).toBe("a")
      expect(await find({}, [{ missing: "verification", where: verified }])).toBe("bc")

      expect(
        await database.findMany("verification", {
          where: {},
          select: ["identityVerified"],
          include: {
            user: {
              table: "user",
              where: { id: parent("userId"), passkeyOnly: false },
              select: ["twoFactorEnabled", "passkeyOnly"]
            }
          },
          orderBy: [
            ["identityVerified", "desc"],
            ["id", "asc"],
            // The first one counts.
            ["id", "desc"]
          ]
        })
      ).toStrictEqual([
        { identityVerified: true, user: { twoFactorEnabled: true, passkeyOnly: false } },
        { identityVerified: false, user: null },
        { identityVerified: false, user: { twoFactorEnabled: false, passkeyOnly: false } }
      ])

      const from = { table: "user", where: { id: "b", passkeyOnly: true } } as const

      const values = {
        id: "y",
        action: "account_deletion",
        createdAt: at(1),
        updatedAt: at(1),
        expiresAt: at(100)
      }

      const results = await database.transaction([
        {
          insert: "verification",
          from,
          values: { ...values, id: "copy", identityVerified: parent("passkeyOnly") },
          when: [{ exists: "user", where: { id: parent("id"), twoFactorEnabled: false } }],
          result: "count"
        },
        {
          insert: "verification",
          values: { ...values, identityVerified: false },
          onConflict: [
            { where: { identityVerified: true }, set: { identityVerified: false } },
            {
              where: { identityVerified: false },
              set: { identityVerified: true, expiresAt: at(5) }
            }
          ],
          result: "count"
        },
        {
          findMany: "verification",
          where: { identityVerified: true },
          select: ["id", "identityVerified"],
          orderBy: [["id", "asc"]]
        },
        {
          update: "user",
          where: { id: "a", twoFactorEnabled: true },
          set: { twoFactorEnabled: false, passkeyOnly: true },
          result: "count"
        },
        {
          update: "user",
          where: { id: "a", twoFactorEnabled: true },
          set: { passkeyOnly: false },
          result: "count"
        },
        {
          findOne: "user",
          where: { id: "a" },
          select: ["twoFactorEnabled", "passkeyOnly"],
          include: {
            session: { table: "session", where: { userId: parent("id") }, select: ["id"] }
          }
        },
        { delete: "verification", where: { identityVerified: false }, result: "count" }
      ])

      expect(results).toStrictEqual([
        1,
        1,
        [
          { id: "copy", identityVerified: true },
          { id: "x", identityVerified: true },
          { id: "y", identityVerified: true }
        ],
        1,
        0,
        { twoFactorEnabled: false, passkeyOnly: true, session: { id: "1" } },
        1
      ])

      const user = await database.findOne("user", {
        where: { passkeyOnly: true, twoFactorEnabled: false, id: "a" },
        select: ["passkeyOnly"]
      })

      const passkeyOnly: boolean = user!.passkeyOnly
      expect(passkeyOnly).toBe(true)
    }))

  test.each([{}, { optionalFlags: ["passkeyOnly"] }, { optionalFlags: userFlags }] as const)(
    "reads and compares the flags of a user everywhere (%j)",
    (options) =>
      use(async (database) => {
        await database.transaction([
          createUser("a", { passkeyOnly: true }),
          createUser("b", { twoFactorEnabled: true }),
          createUser("c"),
          createSession("1", "a", at(5)),
          createSession("2", "b", at(9))
        ])

        expect(await database.transaction(createFlagSteps(options))).toStrictEqual(
          getFlagResults({ passkeyOnly: "a", twoFactorEnabled: "b" })
        )

        const input = { where: { id: "a" }, select: userFlags, ...options }
        const expected = { passkeyOnly: true, twoFactorEnabled: false }
        expect(await database.findOne("user", input)).toEqual(expected)
        expect(await database.count("user", { where: { passkeyOnly: true }, ...options })).toBe(1)
      })
  )

  test("sorts, and finds related records", () =>
    use(async (database, toId) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b"),
        createSession("1", "a", at(5)),
        createSession("2", "b", at(9)),
        createSession("3", "a", at(9))
      ])

      expect(
        await database.findMany("session", {
          where: {},
          select: ["id", "expiresAt"],
          include: { user: { table: "user", where: { id: parent("userId") }, select: ["name"] } },
          orderBy: [
            ["expiresAt", "desc"],
            ["id", "asc"]
          ]
        })
      ).toEqual([
        { id: "2", expiresAt: at(9), user: { name: null } },
        { id: "3", expiresAt: at(9), user: { name: "Ada" } },
        { id: "1", expiresAt: at(5), user: { name: "Ada" } }
      ])

      const missing = await database.findOne("user", {
        where: { id: "a" },
        select: ["id"],
        include: {
          verification: {
            table: "verification",
            where: { userId: parent("id") },
            select: ["action", "secretHash"]
          }
        }
      })

      expect(missing).toEqual({ id: "a", verification: null })

      await database.insert("rateLimit", { values: { key: toId("a"), count: 2, resetAt: 1 } })

      expect(
        await database.findMany("user", {
          where: {},
          select: [],
          include: {
            rateLimit: { table: "rateLimit", where: { key: parent("id") }, select: ["count"] },
            session: { table: "session", where: { userId: parent("id"), id: "2" }, select: [] }
          },
          orderBy: [["id", "asc"]]
        })
      ).toEqual([
        { rateLimit: { count: 2 }, session: null },
        { rateLimit: null, session: {} }
      ])

      expect(
        await database.findOne("user", { where: { id: "a" }, select: ["id", "id", "name"] })
      ).toEqual({ id: "a", name: "Ada" })

      expect(await database.findMany("user", { where: {}, select: [], orderBy: [] })).toEqual([
        {},
        {}
      ])
    }))

  test("related records can have any name", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b", { name: "Grace" }),
        createSession("1", "a")
      ])

      const user = { table: "user", where: { id: "b" }, select: ["name"] } as const
      const session = { table: "session", where: { userId: parent("id") }, select: ["id"] } as const

      expect(
        await database.findOne("user", {
          where: { id: "a" },
          when: [{ exists: "session", where: { userId: parent("id") } }],
          select: ["name"],
          include: { user, order: user, someUser: session, some_user: user }
        })
      ).toEqual({
        name: "Ada",
        user: { name: "Grace" },
        order: { name: "Grace" },
        someUser: { id: "1" },
        some_user: { name: "Grace" }
      })
    }))

  test("matches long lists", () =>
    use(async (database) => {
      await database.transaction([createUser("7"), createUser(`"x"`), createUser("no")])
      const ids = [...Array.from({ length: 150 }, (_, index) => String(index)), `"x"`]
      expect(await database.count("user", { where: { id: { in: ids } } })).toBe(2)
      expect(await database.delete("user", { where: { id: { in: ids } } })).toBe(2)
      expect(await getIds(database, "user")).toEqual(["no"])
    }))

  test("matches long lists of dates to the millisecond", () =>
    use(async (database) => {
      const time = Date.parse("2027-01-01T00:00:00.123Z")

      await database.transaction(
        [0, 149, 150].map((offset) =>
          createUser(String(offset), { createdAt: new Date(time + offset) })
        )
      )

      const dates = Array.from({ length: 150 }, (_, index) => new Date(time + index))
      expect(await database.count("user", { where: { createdAt: { in: dates } } })).toBe(2)
      expect(await database.delete("user", { where: { createdAt: { in: dates } } })).toBe(2)
      expect(await getIds(database, "user")).toEqual(["150"])
    }))

  test("checks other records", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b"),
        createSession("1", "a"),
        createSession("2", "a")
      ])

      const find = async (
        when: Parameters<typeof database.findMany<"user", ["id"]>>[1]["when"]
      ): Promise<string> =>
        (
          await database.findMany("user", {
            where: {},
            when,
            select: ["id"],
            orderBy: [["id", "asc"]]
          })
        )
          .map(({ id }) => id)
          .join("")

      const where = { userId: parent("id") }
      expect(await find([{ exists: "session", where }])).toBe("a")
      expect(await find([{ missing: "session", where }])).toBe("b")
      expect(await find([{ count: "session", where, lt: 2 }])).toBe("b")
      expect(await find([{ count: "session", where, lt: 3 }])).toBe("ab")
      // Its own table, which the parent is in too.
      expect(await find([{ missing: "user", where: { id: { not: parent("id") } } }])).toBe("")
      expect(await find([{ exists: "user", where: { name: parent("name") } }])).toBe("a")
      expect(await find([{ exists: "user", where: { name: { not: parent("name") } } }])).toBe("")
      expect(await find([{ exists: "user", where: { id: { parent: "id", not: "a" } } }])).toBe("b")
      expect(await find([{ anyOf: [] }])).toBe("")
      expect(await find([{ anyOf: [[]] }])).toBe("ab")

      expect(
        await find([
          {
            anyOf: [
              [
                { exists: "session", where },
                { missing: "user", where: { id: "b" } }
              ],
              [{ missing: "session", where }]
            ]
          },
          { exists: "user", where: { id: "a" } }
        ])
      ).toBe("b")
    }))

  test("inserts from another record", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createSession("1", "a", at(50))])

      const insert = (id: string, sessionId: string, userId: string) =>
        database.insert("verification", {
          from: { table: "session", where: { id: sessionId } },
          values: {
            id,
            action: "application",
            userId: parent("userId"),
            sessionId,
            createdAt: at(1),
            updatedAt: at(1),
            expiresAt: parent("expiresAt")
          },
          when: [{ exists: "user", where: { id: userId } }]
        })

      expect(await insert("x", "1", "a")).toBe(1)
      expect(await insert("y", "none", "a")).toBe(0)
      expect(await insert("z", "1", "none")).toBe(0)

      expect(
        await database.findMany("verification", {
          where: {},
          select: ["id", "userId", "expiresAt", "identityVerified", "targetId"]
        })
      ).toEqual([
        { id: "x", userId: "a", expiresAt: at(50), identityVerified: false, targetId: null }
      ])
    }))

  test("changes a record that already exists when it is inserted", () =>
    use(async (database) => {
      const insert = (resetAt: number) =>
        database.insert("rateLimit", {
          values: { key: "a", count: 1, resetAt },
          onConflict: [
            { where: { resetAt: { lt: 10 } }, set: { resetAt } },
            // Both match when it is lower than 10.
            {
              where: { resetAt: { lt: 20 }, count: { lt: 3 } },
              set: { count: { increment: 1 }, resetAt: { max: 15 } }
            }
          ]
        })

      const get = async () => {
        const [record] = await database.findMany("rateLimit", {
          where: {},
          select: ["key", "count", "resetAt"]
        })

        return [record!.count, record!.resetAt]
      }

      expect(await insert(5)).toBe(1)
      expect(await get()).toEqual([1, 5])
      expect(await insert(12)).toBe(1)
      expect(await get()).toEqual([1, 12])
      expect(await insert(30)).toBe(1)
      expect(await get()).toEqual([2, 15])
      expect(await insert(30)).toBe(1)
      expect(await insert(30)).toBe(0)
      expect(await get()).toEqual([3, 15])
    }))

  test("an empty change of a record that already exists still counts", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { name: "Ada" })])
      const values = { id: "a", createdAt: at(2), updatedAt: at(2) }

      const insert = (onConflict: { where?: { name: string }; set: object }[]) =>
        database.insert("user", { values, onConflict })

      expect(await insert([{ set: {} }])).toBe(1)
      expect(await insert([{ where: { name: "Ada" }, set: {} }])).toBe(1)
      expect(await insert([{ where: { name: "Grace" }, set: {} }])).toBe(0)
      expect(await insert([])).toBe(0)

      expect(
        await database.findOne("user", { where: { id: "a" }, select: ["name", "createdAt"] })
      ).toEqual({ name: "Ada", createdAt: at(1) })
    }))

  test("a unique value can only be used once", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { username: "ada" }), createUser("b")])

      await expect(database.transaction([createUser("a")])).rejects.toThrow(DatabaseConstraintError)

      await expect(
        database.insert("user", {
          values: { id: "c", username: "ada", createdAt: at(1), updatedAt: at(1) }
        })
      ).rejects.toThrow(DatabaseConstraintError)

      await expect(
        database.update("user", { where: { id: "b" }, set: { username: "ada" } })
      ).rejects.toThrow(DatabaseConstraintError)

      // It changes neither of them.
      await expect(
        database.update("user", { where: {}, set: { username: "grace" } })
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await database.count("user", { where: { username: "grace" } })).toBe(0)

      // Any number can have none.
      expect(await database.update("user", { where: { id: "a" }, set: { username: null } })).toBe(1)

      expect(await getIds(database, "user")).toEqual(["a", "b"])
    }))

  test("updates", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { updatedAt: at(5) }),
        createUser("b", { updatedAt: at(5) }),
        createSession("1", "a")
      ])

      const getUsers = () =>
        database.findMany("user", {
          where: {},
          select: ["name", "updatedAt"],
          orderBy: [["id", "asc"]]
        })

      const from = { table: "session", where: { id: "1" } } as const
      const where = { id: parent("userId") }

      expect(
        await database.update("user", {
          from,
          where,
          set: { name: "x", updatedAt: { max: at(3) } }
        })
      ).toBe(1)

      expect(await getUsers()).toEqual([
        { name: "x", updatedAt: at(5) },
        { name: null, updatedAt: at(5) }
      ])

      expect(
        await database.update("user", {
          where: { name: null },
          when: [{ missing: "session", where: { userId: parent("id") } }],
          set: { name: "y", updatedAt: { max: at(8) } }
        })
      ).toBe(1)

      expect(await getUsers()).toEqual([
        { name: "x", updatedAt: at(5) },
        { name: "y", updatedAt: at(8) }
      ])

      const missing = { table: "session", where: { id: "none" } } as const
      expect(await database.update("user", { from: missing, where, set: { name: "z" } })).toBe(0)

      expect(await database.update("user", { from: missing, where: {}, set: { name: "z" } })).toBe(
        0
      )

      // Changes nothing, and still counts them.
      expect(await database.update("user", { where: {}, set: {} })).toBe(2)
      expect((await getUsers()).map(({ name }) => name)).toEqual(["x", "y"])
    }))

  test("adds to a number", () =>
    use(async (database) => {
      await database.insert("rateLimit", { values: { key: "a", count: 5, resetAt: 1 } })

      const increment = (by: number, set = {}) =>
        database.update("rateLimit", {
          where: { key: "a", count: { gt: 2 } },
          set: { count: { increment: by }, ...set }
        })

      expect(await increment(1)).toBe(1)
      expect(await increment(-4, { resetAt: 2 ** 41 })).toBe(1)
      expect(await increment(1, { resetAt: 0 })).toBe(0)

      expect(
        await database.findOne("rateLimit", {
          where: { key: "a" },
          select: ["count", "resetAt"]
        })
      ).toEqual({ count: 2, resetAt: 2 ** 41 })
    }))

  test("deletes what belongs to a verification, and nothing else", () =>
    use(async (database) => {
      const create = () => [
        createVerification("change", "account_deletion"),
        createVerification("identity", "identity_verification", { targetId: "change" }),
        createVerification("code", "identity_verification_email_code", { targetId: "identity" }),
        // Its target is something else, which only has the same ID.
        createVerification("other", "passkey_deletion", { targetId: "change" }),
        createVerification("unrelated", "identity_verification", { targetId: "nothing" })
      ]

      await database.transaction([createUser("a"), createUser("b"), ...create()])
      const where = { id: "change" }
      const when = [{ exists: "user", where: { id: "none" } }] as const
      expect(await database.delete("verification", { where, when, cascade: true })).toBe(0)
      expect(await getIds(database, "verification")).toHaveLength(5)
      expect(await database.delete("verification", { where, cascade: true })).toBe(3)
      expect(await getIds(database, "verification")).toEqual(["other", "unrelated"])
      expect(await database.delete("user", { where: { id: { in: ["a", "c"] } } })).toBe(1)

      await database.delete("verification", { where: {} })
      await database.transaction(create())
      const ids = { id: { in: ["change", "identity"] } }
      expect(await database.delete("verification", { where: ids, cascade: true })).toBe(3)

      await database.delete("verification", { where: {} })
      await database.transaction(create())
      expect(await database.delete("verification", { where })).toBe(1)

      expect(
        await database.delete("verification", {
          where: { expiresAt: { lte: at(100) } },
          cleanup: true
        })
      ).toBe(0)

      expect(await getIds(database, "verification")).toEqual([])
    }))

  test("a transaction runs its steps in order", () =>
    use(async (database) => {
      const results = await database.transaction([
        {
          insert: "user",
          values: { id: "a", createdAt: at(1), updatedAt: at(1) },
          result: "count"
        },
        { insert: "user", values: { id: "b", createdAt: at(1), updatedAt: at(1) } },
        { update: "user", where: { id: "a" }, set: { name: "Ada" } },
        { update: "user", where: { id: "c" }, set: { name: "Ada" }, result: "count" },
        { update: "user", where: { id: "c" }, set: { name: "Ada" } },
        { findOne: "user", where: { name: "Ada" }, select: ["id", "name"] },
        { findMany: "user", where: {}, select: ["id"], orderBy: [["id", "asc"]] },
        { count: "user", where: {} },
        {
          update: "user",
          where: { id: "a" },
          set: { updatedAt: { max: at(3) } },
          result: "count"
        },
        { delete: "user", where: { updatedAt: at(3) } },
        { findOne: "user", where: { id: "a" }, select: ["id"] },
        { delete: "user", where: {}, result: "count" }
      ])

      const typedResults: [
        number,
        undefined,
        undefined,
        number,
        undefined,
        { id: string; name: string | null } | null,
        { id: string }[],
        number,
        number,
        undefined,
        { id: string } | null,
        number
      ] = results

      expect(typedResults).toStrictEqual([
        1,
        undefined,
        undefined,
        0,
        undefined,
        { id: "a", name: "Ada" },
        [{ id: "a" }, { id: "b" }],
        2,
        1,
        undefined,
        null,
        1
      ])

      expect(await getIds(database, "user")).toEqual([])
    }))

  test("a transaction counts what a step changed itself", () =>
    use(async (database) => {
      const userIds = Array.from({ length: 150 }, (_, index) => `user${index}`)

      await database.transaction([
        createUser("a"),
        ...["1", "2", "3"].map((id) => createSession(id, "a")),
        ...userIds.map((id) => createUser(id)),
        createVerification("change", "account_deletion"),
        createVerification("identity", "identity_verification", { targetId: "change" }),
        createVerification("old", "account_deletion", { expiresAt: at(1) })
      ])

      const values = { id: "a", createdAt: at(2), updatedAt: at(2) }

      expect(
        await database.transaction([
          { insert: "user", values, onConflict: [{ set: { name: "Ada" } }], result: "count" },
          { insert: "user", values, onConflict: [{ where: { name: null }, set: {} }] },
          {
            insert: "user",
            values,
            onConflict: [{ where: { name: null }, set: {} }],
            result: "count"
          },
          { delete: "verification", where: { expiresAt: { lte: at(1) } }, cleanup: true },
          { delete: "verification", where: { id: "change" }, cascade: true, result: "count" },
          // Some databases also delete its sessions, which aren't counted.
          { delete: "user", where: { id: "a" }, result: "count" },
          { update: "user", where: { id: { in: userIds } }, set: {}, result: "count" },
          { delete: "user", where: { id: { in: userIds } }, result: "count" },
          { count: "verification", where: {} }
        ])
      ).toStrictEqual([1, undefined, 0, undefined, 2, 1, 150, 150, 0])
    }))

  test("a write counts what it matched, even if the values stay the same", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { name: "Ada" }), createUser("b")])
      const set = { name: "Ada", createdAt: at(1) }

      for (const values of [set, {}]) {
        expect(await database.update("user", { where: { id: "a" }, set: values })).toBe(1)
        expect(await database.update("user", { where: {}, set: values })).toBe(2)
        expect(await database.update("user", { where: { id: "c" }, set: values })).toBe(0)
      }

      expect(
        await database.insert("user", { values: { id: "c", createdAt: at(1), updatedAt: at(1) } })
      ).toBe(1)

      expect(await database.delete("user", { where: { id: { in: ["a", "c", "d"] } } })).toBe(2)
      expect(await database.delete("user", { where: { id: "a" } })).toBe(0)
    }))

  test("a cleanup never counts, and is undone with the steps next to it", () =>
    use(async (database) => {
      const where = { expiresAt: { lte: at(5) } }
      const cleanup = { delete: "verification", where, cleanup: true } as const

      const insertExpired = () =>
        database.transaction([
          createVerification("old", "signup", { expiresAt: at(5) }),
          createVerification("new", "signup", { expiresAt: at(6) })
        ])

      await insertExpired()

      await expect(
        database.transaction([createUser("a"), cleanup, createUser("a")])
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await getIds(database, "verification")).toEqual(["new", "old"])
      expect(await getIds(database, "user")).toEqual([])
      expect(await database.transaction([createUser("a"), cleanup])).toEqual([undefined, undefined])
      expect(await getIds(database, "verification")).toEqual(["new"])
      await database.delete("verification", { where: {} })
      await insertExpired()

      // As a step it has no result, and the method has nothing to return.
      const [result] = await database.transaction([cleanup])
      expect(result).toBeUndefined()
      expect(await getIds(database, "verification")).toEqual(["new"])
      await database.delete("verification", { where: {} })
      await insertExpired()
      expect(await database.delete("verification", { where, cleanup: true })).toBe(0)
      expect(await getIds(database, "verification")).toEqual(["new"])
    }))

  test("an invalid date is never saved", () =>
    use(async (database) => {
      await database.transaction([createUser("a")])
      const invalid = at(NaN)

      const steps: Step[] = [
        createUser("b", { createdAt: invalid }),
        { update: "user", where: { id: "a" }, set: { updatedAt: invalid } },
        { update: "user", where: { id: "a" }, set: { updatedAt: { max: invalid } } }
      ]

      for (const step of steps) {
        await expect(database.transaction([createUser("c"), step])).rejects.toThrow()
      }

      expect(await database.findMany("user", { where: {}, select: ["id", "updatedAt"] })).toEqual([
        { id: "a", updatedAt: at(1) }
      ])
    }))

  test("only one of two transactions deletes a record", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createVerification("code", "email_code_signin")])

      const claim = async () => {
        const [, count] = await database.transaction([
          { update: "user", where: { id: "a" }, set: {} },
          { delete: "verification", where: { id: "code" }, result: "count" }
        ])

        return count
      }

      expect((await Promise.all([claim(), claim(), claim()])).sort()).toEqual([0, 0, 1])
    }))

  test("an error undoes the whole transaction", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { username: "ada" })])

      await expect(
        database.transaction([
          createUser("b"),
          { update: "user", where: { id: "a" }, set: { name: "Ada" } },
          { delete: "user", where: { id: "a" }, result: "count" },
          createUser("c"),
          createUser("c")
        ])
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await getIds(database, "user")).toEqual(["a"])
      expect(await database.count("user", { where: { name: null } })).toBe(1)
    }))

  test("a limit lets the maximum through at the same moment", () =>
    use(async (database) => {
      const limit = new DatabaseLimit(database, "test", 5, minute)
      const results = await Promise.all(Array.from({ length: 20 }, () => limit.consume("a")))
      expect(results.filter(Boolean)).toHaveLength(5)
    }))

  test("gives back one request at a time, exactly like his limit", () =>
    use(async (database) => {
      advanceTime(0)
      const limit = new DatabaseRefillLimit(database, "test", 5, 30 * minute)
      const his = new Limit(10, 5, 30 * minute)
      const results: boolean[] = []

      // Never waits until all are back, which would be different.
      for (const wait of [0, 7, 29, 1, 0, 13, 0, 0, 11, 6, 0, 23, 0, 29, 29, 0, 2, 28, 0, 17, 0]) {
        advanceTime(wait * minute)

        for (const key of ["a", "b"]) {
          const allowed = await limit.consume(key)
          expect(allowed).toBe(his.consume(key))
          results.push(allowed)
        }
      }

      expect(new Set(results)).toEqual(new Set([true, false]))
    }))

  test("a limit that gives back requests keeps when all of them are back", () =>
    use(async (database) => {
      advanceTime(0)
      const start = Date.now()
      const limit = new DatabaseRefillLimit(database, "test", 3, minute)

      const getRecord = () =>
        database.findOne("rateLimit", {
          where: { key: "test:a" },
          select: ["count", "resetAt"]
        })

      const results = await Promise.all(Array.from({ length: 9 }, () => limit.consume("a")))
      expect(results.filter(Boolean)).toHaveLength(3)
      const full = { count: 3, resetAt: start + 3 * minute }
      expect(await getRecord()).toEqual(full)
      advanceTime(minute - 1)
      expect(await limit.consume("a")).toBe(false)
      expect(await getRecord()).toEqual(full)
      advanceTime(1)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 4, resetAt: start + 4 * minute })
      advanceTime(3 * minute - 1)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 5, resetAt: start + 5 * minute })
      advanceTime(minute + 1)
      expect(Date.now()).toBe(start + 5 * minute)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 1, resetAt: start + 6 * minute })
    }))

  test("a limit starts again after its quiet time", () =>
    use(async (database) => {
      advanceTime(0)
      const limit = new DatabaseLimit(database, "test", 2, minute)

      const getRecord = () =>
        database.findOne("rateLimit", {
          where: { key: "test:a" },
          select: ["count", "resetAt"]
        })

      expect(await limit.check("a")).toBe(true)
      expect(await getRecord()).toBeNull()
      expect(await limit.consume("a")).toBe(true)
      expect(await limit.check("a")).toBe(true)
      advanceTime(minute - 1)
      const resetAt = Date.now() + minute
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 2, resetAt })
      expect(await limit.consume("b")).toBe(true)

      // Refused ones change nothing, so they don't make it last longer.
      advanceTime(minute - 1)
      expect(await limit.check("a")).toBe(false)
      expect(await limit.consume("a")).toBe(false)
      expect(await getRecord()).toEqual({ count: 2, resetAt })

      advanceTime(1)
      expect(await limit.check("a")).toBe(true)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 1, resetAt: Date.now() + minute })

      // Another server's clock can be ahead.
      advanceTime(-1)
      expect(await limit.check("a")).toBe(true)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 2, resetAt: Date.now() + 1 + minute })
      expect(await limit.check("a")).toBe(false)
      expect(await limit.consume("a")).toBe(false)

      await limit.reset("a")
      expect(await getRecord()).toBeNull()
      expect(await limit.consume("a")).toBe(true)
    }))
}
