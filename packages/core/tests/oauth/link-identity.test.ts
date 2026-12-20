import { afterEach, describe, expect, it, vi } from "vitest"
import { decrypt } from "../../src/lib/encrypt"
import { linkIdentity } from "../../src/oauth/link-identity"
import { createTestInternals } from "../helpers/create-test-internals"
import { required } from "../helpers/required"
import { insertUser, selectRow } from "../helpers/rows"

afterEach(() => {
  vi.restoreAllMocks()
})

const github = (login: string) => ({
  providerUserId: "4242",
  label: login,
  tokens: { accessToken: `${login}-token`, refreshToken: `${login}-refresh` }
})

async function setup() {
  const context = await createTestInternals()
  const ada = await insertUser(context.db, { email: "ada@example.com" })
  const grace = await insertUser(context.db, {
    email: "grace@example.com"
  })
  const stored = async () =>
    required(
      await selectRow(context.db, "identities", {
        provider: { eq: "github" },
        providerUserId: { eq: "4242" }
      }),
      "identity"
    )

  return { ...context, ada, grace, stored }
}

describe("linkIdentity", () => {
  it("never updates a row another user owns", async () => {
    const { internals, ada, grace, stored } = await setup()
    await linkIdentity(internals, ada.id, "github", github("ada"))
    const before = await stored()

    await expect(
      linkIdentity(internals, grace.id, "github", github("grace"))
    ).rejects.toMatchObject({ errorCode: "provider_conflict" })

    expect(await stored()).toEqual(before)
    expect(before.userId).toBe(ada.id)
  })

  it("answers provider_conflict when another user's insert lands first", async () => {
    const { internals, db, ada, grace, stored } = await setup()
    const insert = db.insert.bind(db)
    let raced = false
    vi.spyOn(db, "insert").mockImplementation(async (query) => {
      if (!raced && query.table === "identities") {
        raced = true
        await linkIdentity(internals, ada.id, "github", github("ada"))
      }
      return insert(query)
    })

    await expect(
      linkIdentity(internals, grace.id, "github", github("grace"))
    ).rejects.toMatchObject({ errorCode: "provider_conflict" })

    expect(db.rows("identities")).toHaveLength(1)
    expect(await stored()).toMatchObject({ userId: ada.id, label: "ada" })
    expect(
      await decrypt(
        await internals.encryptionKey(),
        required((await stored()).accessToken, "access token")
      )
    ).toBe("ada-token")
  })

  it("updates its own row when its own insert lands first", async () => {
    const { internals, db, ada, stored } = await setup()
    const insert = db.insert.bind(db)
    let raced = false
    vi.spyOn(db, "insert").mockImplementation(async (query) => {
      if (!raced && query.table === "identities") {
        raced = true
        await linkIdentity(internals, ada.id, "github", github("ada"))
      }
      return insert(query)
    })

    await linkIdentity(internals, ada.id, "github", github("ada-lovelace"))

    expect(db.rows("identities")).toHaveLength(1)
    expect(await stored()).toMatchObject({
      userId: ada.id,
      label: "ada-lovelace"
    })
    expect(
      await decrypt(
        await internals.encryptionKey(),
        required((await stored()).refreshToken, "refresh token")
      )
    ).toBe("ada-lovelace-refresh")
  })

  it("answers provider_conflict when the row changes owner before the update", async () => {
    const { internals, db, ada, grace, stored } = await setup()
    await linkIdentity(internals, ada.id, "github", github("ada"))
    const select = db.select.bind(db)
    let moved: Awaited<ReturnType<typeof stored>> | undefined
    vi.spyOn(db, "select").mockImplementation(async (query) => {
      const rows = await select(query)
      if (!moved && query.table === "identities") {
        ;[moved] = await db.update({
          table: "identities",
          where: { providerUserId: { eq: "4242" } },
          values: { userId: grace.id }
        })
      }
      return rows
    })

    await expect(
      linkIdentity(internals, ada.id, "github", github("ada-lovelace"))
    ).rejects.toMatchObject({ errorCode: "provider_conflict" })

    vi.restoreAllMocks()
    expect(await stored()).toEqual(moved)
    expect(moved?.userId).toBe(grace.id)
  })

  it("throws the store's error when the insert failed for another reason", async () => {
    const { internals, db, ada } = await setup()
    vi.spyOn(db, "insert").mockRejectedValue(new Error("connection lost"))

    await expect(
      linkIdentity(internals, ada.id, "github", github("ada"))
    ).rejects.toThrow("connection lost")
  })
})
