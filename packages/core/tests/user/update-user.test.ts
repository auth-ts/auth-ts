import { describe, expect, it, vi } from "vitest"
import { updateUser } from "../../src/user/update-user"
import { createTestInternals } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser, selectRow } from "../helpers/rows"

describe("updateUser", () => {
  it("applies the defined fields and returns the row as it now stands", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, { emailAddress: "ada@example.com" })

    const updated = await updateUser(internals, user, { name: "Ada" })

    expect(updated?.name).toBe("Ada")
    expect((await selectRow(db, "users", { id: { eq: user.id } }))?.name).toBe(
      "Ada"
    )
  })

  it("treats undefined as leave alone rather than as null", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, {
      emailAddress: "ada@example.com",
      image: "https://img.example/a.png"
    })

    const updated = await updateUser(internals, user, {
      name: "Ada",
      image: undefined
    })

    expect(updated?.image).toBe("https://img.example/a.png")
  })

  it("writes nothing when every field was undefined", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, { emailAddress: "ada@example.com" })
    const update = vi.spyOn(db, "update")

    const unchanged = await updateUser(internals, user, {
      name: undefined,
      image: undefined
    })

    expect(update).not.toHaveBeenCalled()
    expect(unchanged).toBe(user)
  })

  it("writes null when null is what was asked for", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, {
      emailAddress: "ada@example.com",
      name: "Ada"
    })

    const updated = await updateUser(internals, user, { name: null })

    expect(updated?.name).toBeNull()
    expect(
      (await selectRow(db, "users", { id: { eq: user.id } }))?.name
    ).toBeNull()
  })

  it("returns what the database stored, not what was asked for", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, { emailAddress: "ada@example.com" })
    const stamped = new Date("2030-01-01T00:00:00Z")
    const update = db.update.bind(db)
    vi.spyOn(db, "update").mockImplementation((query) =>
      update({
        ...query,
        values: {
          ...query.values,
          name: "ADA",
          updatedAt: stamped
        } as typeof query.values
      })
    )

    const updated = required(
      await updateUser(internals, user, { name: "Ada" }),
      "updated user"
    )

    expect(updated.name).toBe("ADA")
    expect(updated.updatedAt).toEqual(stamped)
    expect(updated).toEqual(
      await selectRow(db, "users", { id: { eq: user.id } })
    )
  })

  it("returns nothing when the user was deleted first", async () => {
    const { internals, db } = await createTestInternals()
    const user = await insertUser(db, { emailAddress: "ada@example.com" })
    await db.delete({ table: "users", where: { id: { eq: user.id } } })

    expect(await updateUser(internals, user, { name: "Ada" })).toBeUndefined()
    expect(db.users()).toEqual([])
  })

  it("called in process, ignores the request URL", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)

    const updated = await server.auth.updateUser({
      headers: new Headers({ authorization: `Bearer ${token}` }),
      requestURL: "https://example.com/settings",
      name: "Ada"
    })

    expect(updated.name).toBe("Ada")
  })

  it("answers unauthenticated when the user is deleted mid-request", async () => {
    const server = await createTestServer()
    const { token, user } = await signInWithCode(server)
    const update = server.db.update.bind(server.db)
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (query.table === "users") {
        await server.db.delete({
          table: "users",
          where: { id: { eq: user.id } }
        })
      }
      return update(query)
    })

    const response = await server.auth.handler(
      request("POST", "/api/auth/user", { token, body: { name: "Ada" } })
    )

    expect(response.status).toBe(401)
    expect(((await response.json()) as { code: string }).code).toBe(
      "unauthenticated"
    )
  })
})
