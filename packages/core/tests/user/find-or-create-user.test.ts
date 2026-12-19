import { describe, expect, it, vi } from "vitest"
import { findOrCreateUser } from "../../src/user/find-or-create-user"
import { createTestInternals } from "../helpers/create-test-internals"
import { insertUser, selectRows } from "../helpers/rows"

const ada = { kind: "emailAddress", value: "ada@example.com" } as const

describe("findOrCreateUser", () => {
  it("creates the user on a first sign-in, with the columns core owns spelled out", async () => {
    const { internals, db } = await createTestInternals()

    const { user, created } = await findOrCreateUser(internals, {
      identifier: ada
    })

    expect(created).toBe(true)
    expect(user.emailAddress).toBe("ada@example.com")
    expect(user.type).toBe("user")
    expect(user.phoneNumber).toBeNull()
    expect(db.users()).toHaveLength(1)
  })

  it("returns the same user on the next sign-in rather than creating a second", async () => {
    const { internals, db } = await createTestInternals()

    const first = await findOrCreateUser(internals, { identifier: ada })
    const second = await findOrCreateUser(internals, { identifier: ada })

    expect(second.created).toBe(false)
    expect(second.user.id).toBe(first.user.id)
    expect(db.users()).toHaveLength(1)
  })

  it("writes nothing when the sign-in carries no profile fields", async () => {
    const { internals, db } = await createTestInternals()
    await findOrCreateUser(internals, { identifier: ada })
    const update = vi.spyOn(db, "update")

    await findOrCreateUser(internals, { identifier: ada })

    expect(update).not.toHaveBeenCalled()
  })

  it("fills only a missing name or image on a returning sign-in", async () => {
    const { internals } = await createTestInternals()
    await findOrCreateUser(internals, { identifier: ada, name: "Ada" })

    const { user: updated } = await findOrCreateUser(internals, {
      identifier: ada,
      name: "Ada Lovelace",
      image: "https://img.example/a.png"
    })

    expect(updated.name).toBe("Ada")
    expect(updated.image).toBe("https://img.example/a.png")
  })

  it("writes nothing when the user already has a name and image", async () => {
    const { internals, db } = await createTestInternals()
    await insertUser(db, {
      emailAddress: ada.value,
      name: "Ada",
      image: "https://img.example/mine.png"
    })
    const update = vi.spyOn(db, "update")

    const { user } = await findOrCreateUser(internals, {
      identifier: ada,
      name: "octocat",
      image: "https://img.example/octocat.png"
    })

    expect(update).not.toHaveBeenCalled()
    expect(user.name).toBe("Ada")
    expect(user.image).toBe("https://img.example/mine.png")
  })

  it("keeps a name the user sets while the sign-in reads", async () => {
    const { internals, db } = await createTestInternals()
    const existing = await insertUser(db, { emailAddress: ada.value })
    const update = db.update.bind(db)
    vi.spyOn(db, "update").mockImplementationOnce(async (query) => {
      await update({
        table: "users",
        where: { id: { eq: existing.id } },
        values: { name: "Ada" }
      })
      return update(query)
    })

    const { user } = await findOrCreateUser(internals, {
      identifier: ada,
      name: "octocat"
    })

    expect(user.name).toBe("Ada")
    expect(db.users()[0]?.name).toBe("Ada")
  })

  it("never rewrites type, so signing in cannot demote an administrator", async () => {
    const { internals, db } = await createTestInternals()
    await insertUser(db, { emailAddress: "admin@example.com", type: "admin" })

    const { user: signedIn } = await findOrCreateUser(internals, {
      identifier: { kind: "emailAddress", value: "admin@example.com" }
    })

    expect(signedIn.type).toBe("admin")
  })

  it("applies declared fields on create only, so a sign-in body cannot rewrite them", async () => {
    const { internals } = await createTestInternals({
      user: { additionalFields: { plan: "string" } }
    })

    const { user: created } = await findOrCreateUser(internals, {
      identifier: ada,
      additionalFields: { plan: "pro" }
    })
    const { user: signedIn } = await findOrCreateUser(internals, {
      identifier: ada,
      additionalFields: { plan: "enterprise" }
    })

    expect(created.plan).toBe("pro")
    expect(signedIn.plan).toBe("pro")
  })

  it("settles two first sign-ins on one user: the constraint refuses one, which reads the winner", async () => {
    const { internals, db } = await createTestInternals()

    const [first, second] = await Promise.all([
      findOrCreateUser(internals, { identifier: ada }),
      findOrCreateUser(internals, { identifier: ada })
    ])

    expect(first.user.id).toBe(second.user.id)
    expect([first.created, second.created].sort()).toEqual([false, true])
    expect(
      await selectRows(db, "users", { emailAddress: { eq: ada.value } })
    ).toHaveLength(1)
  })

  it("fills the winner's empty profile when it loses the first sign-in race", async () => {
    const { internals, db } = await createTestInternals()

    await Promise.all([
      findOrCreateUser(internals, { identifier: ada }),
      findOrCreateUser(internals, {
        identifier: ada,
        name: "Ada",
        image: "https://example.com/ada.png"
      })
    ])

    expect(db.users()).toMatchObject([
      { name: "Ada", image: "https://example.com/ada.png" }
    ])
  })

  it("answers conflict when the user is deleted before the profile write", async () => {
    const { internals, db } = await createTestInternals()
    const existing = await insertUser(db, { emailAddress: ada.value })
    const update = db.update.bind(db)
    vi.spyOn(db, "update").mockImplementation(async (query) => {
      await db.delete({ table: "users", where: { id: { eq: existing.id } } })
      return update(query)
    })

    await expect(
      findOrCreateUser(internals, { identifier: ada, name: "Ada" })
    ).rejects.toMatchObject({ code: "conflict" })
  })

  it("keys on the phone number when that is what was proven", async () => {
    const { internals } = await createTestInternals()

    const { user } = await findOrCreateUser(internals, {
      identifier: { kind: "phoneNumber", value: "+15550100" }
    })

    expect(user.phoneNumber).toBe("+15550100")
    expect(user.emailAddress).toBeNull()
  })
})
