import { describe, expect, it, vi } from "vitest"
import { deleteUser } from "../../src/user/delete-user"
import { createTestInternals } from "../helpers/create-test-internals"
import { required } from "../helpers/required"
import { insertFlow, insertUser, selectRows } from "../helpers/rows"

/** A user with one of everything core owns hanging off them. */
async function seed() {
  const context = await createTestInternals()
  const { db } = context
  const user = await insertUser(db, {
    emailAddress: "ada@example.com",
    phoneNumber: "+15550100"
  })

  await db.insert({
    table: "sessions",
    values: {
      userId: user.id,
      secretHash: "hash",
      createdAt: new Date(),
      userAgent: null,
      ipAddress: null,
      updatedAt: new Date()
    }
  })
  await db.insert({
    table: "identities",
    values: {
      userId: user.id,
      provider: "github",
      providerUserId: "1",
      label: "ada@example.com",
      createdAt: new Date(),
      updatedAt: new Date()
    }
  })
  await insertFlow(db, {
    userId: user.id,
    verifyingAction: "email_code_signin"
  })
  await insertFlow(db, {
    userId: user.id,
    sessionId: "a-session",
    verifyingAction: "account_deletion"
  })

  return { ...context, user }
}

describe("deleteUser", () => {
  it("removes the user and everything of theirs core owns", async () => {
    const { internals, db, user } = await seed()

    await deleteUser(internals, user)

    expect(db.users()).toEqual([])
    expect(await selectRows(db, "sessions")).toEqual([])
    expect(await selectRows(db, "identities")).toEqual([])
    expect(await selectRows(db, "verifications")).toEqual([])
  })

  it("deletes the children itself, so no cascade is required of the store", async () => {
    const { internals, db, user } = await seed()
    const tables: string[] = []
    const original = db.delete.bind(db)
    db.delete = async (input) => {
      tables.push(input.table)
      return original(input)
    }

    await deleteUser(internals, user)

    // Sessions first: a failure part-way through then leaves an account with no
    // live token rather than a live token with no account.
    expect(tables[0]).toBe("sessions")
    expect(tables.at(-1)).toBe("users")
    expect(tables).toContain("identities")
    expect(tables).toContain("verifications")
  })

  it("deletes the user's flows in one delete by userId", async () => {
    const { internals, db, user } = await seed()
    const other = await insertFlow(db, { userId: "someone-else" })
    const remove = vi.spyOn(db, "delete")

    await deleteUser(internals, user)

    expect(
      remove.mock.calls
        .map(([input]) => input)
        .filter((input) => input.table === "verifications")
    ).toEqual([{ table: "verifications", where: { userId: { eq: user.id } } }])
    expect(await selectRows(db, "verifications")).toEqual([other])
  })

  it("deletes the user's sessions in one delete, without listing them", async () => {
    const { internals, db, user } = await seed()
    const read = vi.spyOn(db, "select")
    const remove = vi.spyOn(db, "delete")

    await deleteUser(internals, user)

    expect(read.mock.calls.some(([input]) => input.table === "sessions")).toBe(
      false
    )
    expect(
      remove.mock.calls
        .map(([input]) => input)
        .filter((input) => input.table === "sessions")
    ).toEqual([{ table: "sessions", where: { userId: { eq: user.id } } }])
  })

  it("leaves other people's rows alone", async () => {
    const { internals, db, user } = await seed()
    const grace = await insertUser(db, { emailAddress: "grace@example.com" })
    await db.insert({
      table: "sessions",
      values: {
        userId: grace.id,
        secretHash: "grace-hash",
        createdAt: new Date(),
        userAgent: null,
        ipAddress: null,
        updatedAt: new Date()
      }
    })

    await deleteUser(internals, user)

    expect(db.users().map((row) => row.id)).toEqual([grace.id])
    expect(await selectRows(db, "sessions")).toHaveLength(1)
  })

  it("deletes provider tokens past the first page of identities", async () => {
    const { internals, db, user } = await seed()
    for (let at = 0; at < 150; at++) {
      const identity = required(
        await db.insert({
          table: "identities",
          values: {
            userId: user.id,
            provider: `provider-${at}`,
            providerUserId: "1",
            label: null,
            createdAt: new Date(),
            updatedAt: new Date()
          }
        }),
        "identity"
      )
      await db.insert({
        table: "identitySecrets",
        values: {
          identityId: identity.id,
          accessToken: "token",
          createdAt: new Date(),
          updatedAt: new Date()
        }
      })
    }

    await deleteUser(internals, user)

    expect(await selectRows(db, "identities")).toEqual([])
    expect(await selectRows(db, "identitySecrets")).toEqual([])
  })

  it("deletes the guests merged into the user, with their rows", async () => {
    const { internals, db, user } = await seed()
    const merged = await insertUser(db, {
      type: "guest",
      primaryUserId: user.id
    })
    const other = await insertUser(db, { type: "guest" })
    const sessions = []
    for (const guest of [merged, other]) {
      sessions.push(
        required(
          await db.insert({
            table: "sessions",
            values: {
              userId: guest.id,
              secretHash: `hash-${guest.id}`,
              createdAt: new Date(),
              userAgent: null,
              ipAddress: null,
              updatedAt: new Date()
            }
          }),
          "session"
        )
      )
    }
    for (const guest of [merged, other]) {
      await insertFlow(db, { userId: guest.id })
    }

    await deleteUser(internals, user)

    expect(db.users().map((row) => row.id)).toEqual([other.id])
    expect((await selectRows(db, "sessions")).map((row) => row.userId)).toEqual(
      [other.id]
    )
    expect(
      (await selectRows(db, "verifications")).map((row) => row.userId)
    ).toEqual([other.id])
  })
})
