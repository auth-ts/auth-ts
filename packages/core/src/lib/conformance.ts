import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthInsert,
  AuthRow,
  AuthTable,
  AuthWhere
} from "../core/auth-database"
import { MAX_SESSION_ID_LENGTH } from "../shared/session-transport"

/** One contract requirement and its check. */
export interface AuthDatabaseCheck {
  name: string
  run(db: AuthDatabase): Promise<void>
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function create<T extends AuthTable>(
  db: AuthDatabase,
  table: T,
  values: AuthInsert<"date", AdditionalFieldsSchema, T>
): Promise<AuthRow<"date", AdditionalFieldsSchema, T>> {
  const row = await db.insert({ table, values })
  expect(
    row,
    `insert into ${table} resolved to nothing. It must return the stored row: core has no other way to learn the id your database generated.`
  )
  return row
}

async function refuses(attempt: () => Promise<unknown>, message: string) {
  try {
    await attempt()
  } catch {
    return
  }
  expect(false, message)
}

const future = () => new Date(Date.now() + 60_000)
const past = () => new Date(Date.now() - 60_000)

const flow = (email: string | null, createdAt = new Date()) => ({
  secretHash: unique(),
  userId: null,
  sessionId: null,
  codeHash: unique(),
  codeSalt: unique(),
  identityVerified: false,
  verifyingAction: "signup" as const,
  verifyingActionId: null,
  email,
  phoneNumber: null,
  challenge: null,
  passkeyVerificationChallenge: null,
  passkeyWebauthnCredentialId: null,
  passkeyCosePublicKey: null,
  passkeyWebauthnAuthenticatorId: null,
  passkeyId: null,
  createdAt,
  updatedAt: createdAt
})

const bucket = (key: string) => ({
  key,
  tokenCount: 4,
  lastRefilledAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date()
})

const person = (fields: Record<string, unknown> = {}) => ({
  email: null,
  phoneNumber: null,
  username: null,
  displayUsername: null,
  name: null,
  image: null,
  primaryUserId: null,
  type: "user" as const,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...fields
})

const unique = () =>
  `conformance-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

async function withUser(
  db: AuthDatabase,
  run: (
    user: AuthRow<"date", AdditionalFieldsSchema, "users">
  ) => Promise<void>,
  fields: Record<string, unknown> = {}
) {
  const user = await create(
    db,
    "users",
    person({ email: `${unique()}@example.test`, ...fields })
  )
  try {
    await run(user)
  } finally {
    await db.delete({ table: "users", where: { id: { eq: user.id } } })
  }
}

const session = (userId: string, secretHash: string) => ({
  userId,
  secretHash,
  userAgent: null,
  ipAddress: null,
  createdAt: new Date(),
  updatedAt: new Date()
})

const identity = (userId: string, providerUserId: string) => ({
  userId,
  provider: "github",
  providerUserId,
  label: null,
  scope: null,
  accessToken: null,
  accessTokenExpiresAt: null,
  refreshToken: null,
  refreshTokenExpiresAt: null,
  passwordHash: null,
  passwordSalt: null,
  createdAt: new Date(),
  updatedAt: new Date()
})

function ordered(rows: { createdAt: Date }[], times: number[]) {
  return (
    rows.length === times.length &&
    rows.every((row, index) => row.createdAt.getTime() === times[index])
  )
}

/**
 * What the contract asks of a store, as checks to run against yours.
 *
 * Each check cleans up after itself, so point it at a real database: only a
 * real one shows whether your unique constraints exist and whether `delete`
 * returns what it removed. Each throws on failure, so it fits any runner:
 *
 * ```ts
 * import { authDatabaseChecks } from "@auth-ts/core/testing"
 * import { authDatabase } from "./auth-database"
 *
 * describe("authDatabase", () => {
 *   for (const check of authDatabaseChecks) {
 *     it(check.name, () => check.run(authDatabase))
 *   }
 * })
 * ```
 */
export const authDatabaseChecks: AuthDatabaseCheck[] = [
  {
    name: "insert returns the row as stored, with an id",
    async run(db) {
      const email = `${unique()}@example.test`
      const row = await create(db, "users", person({ email }))
      try {
        expect(
          typeof row.id === "string" && row.id.length > 0,
          "the returned row has no id. Core reads the id back rather than assuming one, so an insert that drops it breaks every sign-in."
        )
        expect(
          row.email === email,
          "the returned row does not carry the value it was given"
        )
      } finally {
        await db.delete({
          table: "users",
          where: { email: { eq: email } }
        })
      }
    }
  },
  {
    name: "select matches on every column given, and only on equality",
    async run(db) {
      const email = `${unique()}@example.test`
      await withUser(
        db,
        async () => {
          const matching = (name: string) =>
            db.select({
              table: "users",
              where: { email: { eq: email }, name: { eq: name } },
              limit: 10,
              orderBy: { id: "asc" }
            })

          expect(
            (await matching("Ada")).length === 1,
            "a where naming two columns did not match the row that has both"
          )
          expect(
            (await matching("Grace")).length === 0,
            "every column in a where has to match. This one matched a row on some of them, which would let one person's code verify against another's identifier."
          )
        },
        { email, name: "Ada" }
      )
    }
  },
  {
    name: "select honours limit and both directions of orderBy",
    async run(db) {
      const identifier = `${unique()}@example.test`
      const times = [3, 1, 2].map(
        (minutes) => new Date(Date.now() + minutes * 60_000)
      )
      for (const createdAt of times) {
        await create(db, "verifications", flow(identifier, createdAt))
      }
      try {
        const page = (direction: "asc" | "desc", limit: number) =>
          db.select({
            table: "verifications",
            where: { email: { eq: identifier } },
            limit,
            orderBy: { createdAt: direction }
          })

        const ascending = times
          .map((date) => date.getTime())
          .sort((a, b) => a - b)

        expect(
          ordered(await page("asc", 10), ascending),
          "orderBy asc did not sort by the column it was given"
        )
        expect(
          ordered(await page("desc", 10), [...ascending].reverse()),
          "orderBy desc did not reverse the order"
        )
        expect(
          (await page("asc", 2)).length === 2,
          "limit did not cap the number of rows returned"
        )
        expect(
          ordered(await page("asc", 2), ascending.slice(0, 2)),
          "limit did not cap from the start of the order"
        )
      } finally {
        await db.delete({
          table: "verifications",
          where: { email: { eq: identifier } }
        })
      }
    }
  },
  {
    name: "update returns the rows it changed",
    run: (db) =>
      withUser(
        db,
        async (row) => {
          const changed = await db.update({
            table: "users",
            where: { id: { eq: row.id } },
            values: { name: "Ada Lovelace" }
          })

          expect(
            changed.length === 1 && changed[0]?.name === "Ada Lovelace",
            "update must return what it wrote, as delete does. Core finds and touches a session in one statement and learns from the result whether there was a live one — an empty return there is an authenticated request refused."
          )
          expect(
            (
              await db.update({
                table: "users",
                where: { id: { eq: crypto.randomUUID() } },
                values: { name: "nobody" }
              })
            ).length === 0,
            "update matched nothing but did not report an empty result"
          )
        },
        { name: "Ada" }
      )
  },
  {
    name: "guest claims atomically match type and unassigned primaryUserId",
    run: (db) =>
      withUser(db, (first) =>
        withUser(db, (second) =>
          withUser(
            db,
            async (guest) => {
              const where = {
                id: { eq: guest.id },
                type: { eq: "guest" as const },
                primaryUserId: { eq: null }
              }
              const [unclaimed] = await db.select({
                table: "users",
                where,
                limit: 1,
                orderBy: { id: "asc" }
              })
              expect(
                unclaimed?.id === guest.id,
                "null equality MUST match an unassigned primaryUserId"
              )
              const refused = await db.update({
                table: "users",
                where: { ...where, type: { eq: "user" } },
                values: { primaryUserId: first.id }
              })
              expect(
                refused.length === 0,
                "a guest claim MUST match every condition"
              )

              const claims = await Promise.all(
                [first, second].map((target) =>
                  db.update({
                    table: "users",
                    where,
                    values: { primaryUserId: target.id }
                  })
                )
              )
              const changed = claims.flat()
              expect(
                changed.length === 1,
                "competing guest claims MUST return exactly one changed row"
              )
              const stale = await db.update({
                table: "users",
                where,
                values: { type: "user" }
              })
              expect(
                stale.length === 0,
                "a merged guest MUST NOT be upgraded by a stale claim"
              )
              const [stored] = await db.select({
                table: "users",
                where: { id: { eq: guest.id } },
                limit: 1,
                orderBy: { id: "asc" }
              })
              expect(
                stored?.type === "guest" &&
                  stored.primaryUserId === changed[0]?.primaryUserId,
                "a losing guest claim MUST NOT overwrite the stored winner"
              )
            },
            { type: "guest", email: null }
          )
        )
      )
  },
  {
    name: "a flow sets its address, number or passkey once, matching null",
    async run(db) {
      const secretHash = unique()
      const pending = await create(db, "verifications", {
        ...flow(null),
        secretHash
      })
      try {
        for (const column of [
          "email",
          "phoneNumber",
          "passkeyWebauthnCredentialId"
        ] as const) {
          const sets = await Promise.all(
            [unique(), unique()].map((value) =>
              db.update({
                table: "verifications",
                where: { id: { eq: pending.id }, [column]: { eq: null } },
                values: { [column]: value }
              })
            )
          )
          expect(
            sets.flat().length === 1,
            `competing sets on a null ${column} MUST change exactly one row`
          )
        }
        const cleared = await db.update({
          table: "verifications",
          where: { secretHash: { eq: secretHash } },
          values: { codeHash: null, codeSalt: null }
        })
        expect(
          cleared[0]?.codeHash === null,
          "update MUST write null, which is how a code is revoked"
        )
      } finally {
        await db.delete({
          table: "verifications",
          where: { id: { eq: pending.id } }
        })
      }
    }
  },
  {
    name: "an empty name or image fills once, matching null",
    run: (db) =>
      withUser(db, async (user) => {
        for (const fill of [
          (name: string) => ({
            where: { name: { eq: null } },
            values: { name }
          }),
          (image: string) => ({
            where: { image: { eq: null } },
            values: { image }
          })
        ]) {
          const sets = await Promise.all(
            [unique(), unique()].map((value) => {
              const { where, values } = fill(value)
              return db.update({
                table: "users",
                where: { id: { eq: user.id }, ...where },
                values
              })
            })
          )
          expect(
            sets.flat().length === 1,
            "competing fills on a null name or image MUST change exactly one row"
          )
        }
      })
  },
  {
    name: "a range matches on order, and only within its bounds",
    async run(db) {
      const identifier = `${unique()}@example.test`
      const times = [1, 2, 3].map(
        (minutes) => new Date(Date.now() + minutes * 60_000)
      )
      for (const createdAt of times) {
        await create(db, "verifications", flow(identifier, createdAt))
      }
      const [first, second, third] = times as [Date, Date, Date]
      try {
        const count = async (
          where: AuthWhere<"date", AdditionalFieldsSchema, "verifications">
        ) =>
          (
            await db.select({
              table: "verifications",
              where,
              limit: 10,
              orderBy: { createdAt: "asc" }
            })
          ).length

        expect(
          (await count({
            email: { eq: identifier },
            createdAt: { gt: second }
          })) === 1,
          "gt must exclude its own bound and everything below it"
        )
        expect(
          (await count({
            email: { eq: identifier },
            createdAt: { lt: second }
          })) === 1,
          "lt must exclude its own bound and everything above it"
        )
        expect(
          (await count({
            email: { eq: identifier },
            createdAt: { gt: first, lt: third }
          })) === 1,
          "lt and gt together must bound both ends"
        )
        expect(
          (await count({
            email: { eq: identifier },
            createdAt: { gt: third }
          })) === 0,
          "a range past every row must match nothing"
        )
        expect(
          (await count({
            email: { eq: identifier },
            createdAt: { eq: second }
          })) === 1,
          "eq on createdAt must still compare for equality, not order"
        )
      } finally {
        await db.delete({
          table: "verifications",
          where: { email: { eq: identifier } }
        })
      }
    }
  },
  {
    name: "update applies the values it is given, and touches nothing else",
    async run(db) {
      const email = `${unique()}@example.test`
      await withUser(
        db,
        async (row) => {
          await db.update({
            table: "users",
            where: { id: { eq: row.id } },
            values: { name: "Ada Lovelace" }
          })
          const [updated] = await db.select({
            table: "users",
            where: { email: { eq: email } },
            limit: 10,
            orderBy: { id: "asc" }
          })

          expect(updated, "the row disappeared during an update")
          expect(
            updated?.name === "Ada Lovelace",
            "update did not apply its values"
          )
          expect(
            updated?.email === email,
            "update changed a column it was not given. Core sends only what changed, and expects the rest to survive."
          )
        },
        { email, name: "Ada" }
      )
    }
  },
  {
    name: "delete returns what it removed, and nothing when it matched nothing",
    async run(db) {
      const email = `${unique()}@example.test`
      await create(db, "users", person({ email }))

      const removed = await db.delete({
        table: "users",
        where: { email: { eq: email } }
      })
      expect(
        removed.length === 1 && removed[0]?.email === email,
        "delete must return the rows it removed. A single-use code is spent by this, and a revoke answers 404 from it — an empty return makes both fail open."
      )
      expect(
        (
          await db.delete({
            table: "users",
            where: { email: { eq: email } }
          })
        ).length === 0,
        "delete matched nothing but did not return an empty result"
      )
    }
  },
  {
    name: `sessions.id, when generated, is a string of 1 to ${MAX_SESSION_ID_LENGTH} characters`,
    run: (db) =>
      withUser(db, async (owner) => {
        const held = await create(db, "sessions", session(owner.id, unique()))
        try {
          expect(
            typeof held.id === "string" &&
              held.id.length > 0 &&
              held.id.length <= MAX_SESSION_ID_LENGTH,
            `the session id your database generated is not a string of 1 to ${MAX_SESSION_ID_LENGTH} characters. Every request carries it, so sign-in refuses an empty or longer one.`
          )
        } finally {
          await db.delete({
            table: "sessions",
            where: { id: { eq: held.id } }
          })
        }
      })
  },
  {
    name: "delete matches on every column, so someone else's id matches nothing",
    run: (db) =>
      withUser(db, (owner) =>
        withUser(db, async (stranger) => {
          const held = await create(db, "sessions", session(owner.id, unique()))
          try {
            expect(
              (
                await db.delete({
                  table: "sessions",
                  where: { id: { eq: held.id }, userId: { eq: stranger.id } }
                })
              ).length === 0,
              "a delete naming both id and userId removed a session belonging to someone else. That pair is what stops one signed-in person revoking another's devices."
            )
          } finally {
            await db.delete({
              table: "sessions",
              where: { id: { eq: held.id } }
            })
          }
        })
      )
  },
  {
    name: "an id the column cannot hold matches nothing, without throwing",
    async run(db) {
      const malformed = { eq: "not-an-id" }
      const lookups: (() => Promise<unknown[]>)[] = [
        () =>
          db.select({
            table: "users",
            where: { id: malformed },
            limit: 1,
            orderBy: { id: "asc" }
          }),
        () =>
          db.select({
            table: "sessions",
            where: { id: malformed, userId: malformed },
            limit: 1,
            orderBy: { id: "asc" }
          }),
        () =>
          db.select({
            table: "verifications",
            where: { id: malformed },
            limit: 1,
            orderBy: { id: "asc" }
          }),
        () =>
          db.select({
            table: "passkeys",
            where: { id: malformed, userId: malformed },
            limit: 1,
            orderBy: { id: "asc" }
          }),
        () =>
          db.select({
            table: "identities",
            where: { id: malformed, userId: malformed },
            limit: 1,
            orderBy: { id: "asc" }
          }),
        () =>
          db.update({
            table: "verifications",
            where: { id: malformed },
            values: { identityVerified: true }
          }),
        () =>
          db.delete({
            table: "sessions",
            where: { id: malformed, userId: malformed }
          })
      ]
      for (const lookup of lookups) {
        const rows = await lookup().catch(() => undefined)
        expect(
          rows?.length === 0,
          "a lookup by an id your column cannot hold, such as a non-UUID string on a uuid column, threw or returned rows. Ids arrive from requests and cookies, so a throw answers 500 to anyone who sends one; it must match nothing."
        )
      }
      const results = await db.transaction
        ?.call(db, [
          {
            update: {
              table: "verifications",
              where: { id: malformed },
              values: { identityVerified: true }
            }
          },
          { delete: { table: "sessions", where: { id: malformed } } }
        ])
        .catch(() => undefined)
      expect(
        !db.transaction ||
          results?.every((rows) => Array.isArray(rows) && rows.length === 0),
        "a transaction whose writes name an id your column cannot hold threw or changed rows. Each such write must match nothing, as it does outside a transaction."
      )
    }
  },
  {
    name: "users.id is unique",
    async run(db) {
      const id = crypto.randomUUID()
      const email = `${unique()}@example.test`
      await create(db, "users", person({ id, email }))
      try {
        await refuses(
          () =>
            db.insert({
              table: "users",
              values: person({ id, email: `${unique()}@example.test` })
            }),
          "a second user was inserted with an id already in use. id must be the primary key: with generateId, a repeated id would otherwise replace an account instead of failing."
        )
        const [stored] = await db.select({
          table: "users",
          where: { id: { eq: id } },
          limit: 2,
          orderBy: { id: "asc" }
        })
        expect(
          stored?.email === email,
          "an insert with an id already in use changed the stored row. It must throw and leave that row as it was."
        )
      } finally {
        await db.delete({ table: "users", where: { id: { eq: id } } })
      }
    }
  },
  {
    name: "users.email is unique",
    async run(db) {
      const email = `${unique()}@example.test`
      await withUser(
        db,
        () =>
          refuses(
            () => db.insert({ table: "users", values: person({ email }) }),
            "a second user was inserted with the same email address. Core reads before it inserts, so this constraint is what decides the race between two first sign-ins — without it they become two accounts for one person."
          ),
        { email }
      )
    }
  },
  {
    name: "users.phoneNumber is unique",
    async run(db) {
      const phoneNumber = `+1555${Math.floor(Math.random() * 9_000_000) + 1_000_000}`
      await withUser(
        db,
        () =>
          refuses(
            () =>
              db.insert({ table: "users", values: person({ phoneNumber }) }),
            "a second user was inserted with the same phone number, so two sign-ins from one number can become two accounts"
          ),
        { phoneNumber }
      )
    }
  },
  {
    name: "users.username is unique",
    async run(db) {
      const username = unique()
      await create(db, "users", person({ username, displayUsername: username }))
      try {
        await refuses(
          () =>
            db.insert({
              table: "users",
              values: person({
                username,
                displayUsername: username.toUpperCase()
              })
            }),
          "a second user was inserted with the same username in other capitals, so one username could sign in to two accounts. The constraint belongs on username, not displayUsername."
        )
      } finally {
        await db.delete({
          table: "users",
          where: { username: { eq: username } }
        })
      }
    }
  },
  {
    name: "passkeys.webauthnCredentialId is unique",
    run: (db) =>
      withUser(db, async (owner) => {
        const passkey = {
          userId: owner.id,
          webauthnCredentialId: unique(),
          webauthnAuthenticatorId: unique(),
          cosePublicKey: unique(),
          name: "Conformance",
          createdAt: new Date(),
          updatedAt: new Date()
        }
        try {
          const stored = await create(db, "passkeys", passkey)
          expect(
            stored.cosePublicKey === passkey.cosePublicKey &&
              stored.webauthnAuthenticatorId ===
                passkey.webauthnAuthenticatorId &&
              stored.name === passkey.name,
            "passkeys did not return cosePublicKey, webauthnAuthenticatorId and name as written. A sign-in verifies its signature against that key."
          )
          await refuses(
            () => db.insert({ table: "passkeys", values: passkey }),
            "one WebAuthn credential was stored twice. Core looks the credential up before it inserts, so two registrations at once both find nothing; this index is what stops one credential signing in to two accounts."
          )
        } finally {
          await db.delete({
            table: "passkeys",
            where: { userId: { eq: owner.id } }
          })
        }
      })
  },
  {
    name: "identities are unique on (provider, providerUserId)",
    run: (db) =>
      withUser(db, async (owner) => {
        const providerUserId = unique()
        try {
          await create(db, "identities", identity(owner.id, providerUserId))
          await refuses(
            () =>
              db.insert({
                table: "identities",
                values: identity(owner.id, providerUserId)
              }),
            "one provider account was linked twice. Core looks the pair up before it inserts, so two concurrent sign-ins both find nothing — this index is what refuses the loser."
          )
        } finally {
          await db.delete({
            table: "identities",
            where: { providerUserId: { eq: providerUserId } }
          })
        }
      })
  },
  {
    name: "identities keep a provider's tokens and when they expire",
    run: (db) =>
      withUser(db, async (owner) => {
        const providerUserId = unique()
        const accessTokenExpiresAt = future()
        const refreshTokenExpiresAt = new Date(Date.now() + 120_000)
        try {
          const linked = await create(db, "identities", {
            ...identity(owner.id, providerUserId),
            accessToken: "encrypted-access-token"
          })
          const [updated] = await db.update({
            table: "identities",
            where: { id: { eq: linked.id } },
            values: {
              accessTokenExpiresAt,
              refreshToken: "encrypted-refresh-token",
              refreshTokenExpiresAt
            }
          })

          expect(
            updated?.accessToken === "encrypted-access-token" &&
              updated.refreshToken === "encrypted-refresh-token" &&
              updated.accessTokenExpiresAt?.getTime() ===
                accessTokenExpiresAt.getTime() &&
              updated.refreshTokenExpiresAt?.getTime() ===
                refreshTokenExpiresAt.getTime(),
            "identities did not return accessToken, accessTokenExpiresAt, refreshToken and refreshTokenExpiresAt as written. Core stores a provider's encrypted tokens there and refreshes them by their expiry."
          )
        } finally {
          await db.delete({
            table: "identities",
            where: { providerUserId: { eq: providerUserId } }
          })
        }
      })
  },
  {
    name: "identities stores passwordHash and passwordSalt, and updates them",
    run: (db) =>
      withUser(db, async (owner) => {
        const where = {
          provider: { eq: "password" },
          providerUserId: { eq: owner.id }
        }
        const stored = async () =>
          (
            await db.select({
              table: "identities",
              where,
              limit: 1,
              orderBy: { id: "asc" }
            })
          )[0]
        try {
          const password = await create(db, "identities", {
            ...identity(owner.id, owner.id),
            provider: "password",
            passwordHash: "hash",
            passwordSalt: "salt"
          })

          expect(
            password.passwordHash === "hash" &&
              password.passwordSalt === "salt",
            "insert did not return identities.passwordHash and identities.passwordSalt. Both are nullable text columns; a password is one identities row."
          )
          expect(
            (await stored())?.passwordSalt === "salt",
            "select did not return identities.passwordSalt. A password is checked against the stored hash and salt, so without them no password ever matches."
          )
          await db.update({
            table: "identities",
            where,
            values: { passwordHash: "new hash", passwordSalt: "new salt" }
          })
          const updated = await stored()
          expect(
            updated?.passwordHash === "new hash" &&
              updated.passwordSalt === "new salt",
            "update did not write identities.passwordHash and identities.passwordSalt. A password reset would report success and leave the old password working."
          )
          const stale = await db.update({
            table: "identities",
            where: { id: { eq: password.id }, passwordHash: { eq: "hash" } },
            values: { passwordHash: "stale hash", passwordSalt: "stale salt" }
          })
          expect(
            stale.length === 0 && (await stored())?.passwordHash === "new hash",
            "update matched an identities.passwordHash the row no longer holds. A stronger hash setting rehashes a password only while its old hash is still stored; matching anyway would undo a password change made in between."
          )
        } finally {
          await db.delete({ table: "identities", where })
        }
      })
  },
  {
    name: "update honours a range on identities.updatedAt, one millisecond either side",
    run: (db) =>
      withUser(db, async (owner) => {
        const providerUserId = unique()
        try {
          const linked = await create(
            db,
            "identities",
            identity(owner.id, providerUserId)
          )
          const read = linked.updatedAt.getTime()
          const where = {
            id: { eq: linked.id },
            updatedAt: { gt: new Date(read - 1), lt: new Date(read + 1) }
          }
          const later = new Date(read + 1)

          const written = await db.update({
            table: "identities",
            where,
            values: { scope: "first", updatedAt: later }
          })
          expect(
            written.length === 1 &&
              written[0]?.updatedAt.getTime() === later.getTime(),
            "update did not match identities.updatedAt between bounds one millisecond either side of the value insert returned, or did not store the new one. Core writes a refreshed provider token only while the row is as it read it; without this the token is never stored."
          )
          const stale = await db.update({
            table: "identities",
            where,
            values: { scope: "stale" }
          })
          expect(
            stale.length === 0,
            "update matched an identities.updatedAt one millisecond older than the stored one. A slower refresh would replace or clear a provider grant written after it read the row."
          )
          const guarded = await db.update({
            table: "identities",
            where: { id: { eq: linked.id }, updatedAt: { lt: later } },
            values: { scope: "guarded" }
          })
          expect(
            guarded.length === 0,
            "lt on identities.updatedAt matched its own bound. A reconnect stamps the row later than every earlier write, and this is what tells it one landed first."
          )
        } finally {
          await db.delete({
            table: "identities",
            where: { providerUserId: { eq: providerUserId } }
          })
        }
      })
  },
  {
    name: "delete honours a range, removing what has expired and keeping what has not",
    async run(db) {
      const identifier = `${unique()}@example.test`
      for (const createdAt of [past(), future()]) {
        await create(db, "verifications", flow(identifier, createdAt))
      }
      try {
        const removed = await db.delete({
          table: "verifications",
          where: {
            email: { eq: identifier },
            createdAt: { lt: new Date() }
          }
        })

        expect(
          removed.length === 1 &&
            removed[0] !== undefined &&
            removed[0].createdAt.getTime() < Date.now(),
          "deleting where createdAt is past a bound must remove exactly the old row. The sweep that keeps sessions, flows, and rate-limit buckets from accumulating is this one delete."
        )

        const left = await db.select({
          table: "verifications",
          where: { email: { eq: identifier } },
          limit: 10,
          orderBy: { id: "asc" }
        })
        expect(
          left.length === 1 &&
            left[0] !== undefined &&
            left[0].createdAt.getTime() > Date.now(),
          "the delete removed the row that had not expired yet, signing people out early"
        )
      } finally {
        await db.delete({
          table: "verifications",
          where: { email: { eq: identifier } }
        })
      }
    }
  },
  {
    name: "transaction, when present, applies every write in order or none",
    async run(db) {
      const { transaction } = db
      if (!transaction) return
      const id = crypto.randomUUID()
      const added = {
        ...person({ email: `${unique()}@example.test` }),
        id
      }
      const find = async (userId: string) => {
        const [row] = await db.select({
          table: "users",
          where: { id: { eq: userId } },
          limit: 1,
          orderBy: { id: "asc" }
        })
        return row
      }

      await withUser(db, async (user) => {
        try {
          await refuses(
            () =>
              transaction.call(db, [
                {
                  update: {
                    table: "users",
                    where: { id: { eq: user.id } },
                    values: { name: "Ada" }
                  }
                },
                { insert: { table: "users", values: added } },
                {
                  insert: {
                    table: "users",
                    values: person({ email: user.email })
                  }
                }
              ]),
            "a transaction whose last write repeats a users.email resolved. It must throw, as insert does."
          )
          expect(
            (await find(user.id))?.name === null && !(await find(id)),
            "a transaction that threw left its earlier writes applied. It must apply all of them or none: core relies on it to change an account and revoke the codes that went with the old one together."
          )

          const [inserted, updated, deleted] = await transaction.call(db, [
            { insert: { table: "users", values: added } },
            {
              update: {
                table: "users",
                where: { id: { eq: id } },
                values: { name: "Ada" }
              }
            },
            { delete: { table: "users", where: { id: { eq: id } } } }
          ])
          expect(
            !Array.isArray(inserted) &&
              inserted?.id === id &&
              Array.isArray(updated) &&
              updated.some((row) => "name" in row && row.name === "Ada") &&
              Array.isArray(deleted) &&
              deleted.length === 1,
            "transaction must resolve to each write's result in order: the row insert returns, then the rows update and delete return."
          )
        } finally {
          await db.delete({ table: "users", where: { id: { eq: id } } })
        }
      })
    }
  }
]

/** Run these too with `rateLimit.storage: "database"`. */
export const rateLimitDatabaseChecks: AuthDatabaseCheck[] = [
  {
    name: "rateLimits.key is unique",
    async run(db) {
      const key = unique()
      await create(db, "rateLimits", bucket(key))
      try {
        await refuses(
          () => db.insert({ table: "rateLimits", values: bucket(key) }),
          "two buckets were stored under one key. Two first requests on a fresh key both find nothing and both insert; this constraint is what makes the loser read again instead of starting a second bucket."
        )
      } finally {
        await db.delete({ table: "rateLimits", where: { key: { eq: key } } })
      }
    }
  },
  {
    name: "update matches on every column it is given, so a stale bucket write changes nothing",
    async run(db) {
      const seen = await create(db, "rateLimits", bucket(unique()))
      try {
        await db.update({
          table: "rateLimits",
          where: { id: { eq: seen.id } },
          values: { tokenCount: 3 }
        })
        const stale = await db.update({
          table: "rateLimits",
          where: {
            id: { eq: seen.id },
            tokenCount: { eq: 4 },
            lastRefilledAt: { eq: seen.lastRefilledAt }
          },
          values: { tokenCount: 3 }
        })
        expect(
          stale.length === 0,
          "an update naming tokenCount matched a row whose tokenCount had moved on. A token is taken by writing only if the row is as it was read; a stale write that lands hands the same token out twice."
        )
      } finally {
        await db.delete({ table: "rateLimits", where: { id: { eq: seen.id } } })
      }
    }
  }
]
