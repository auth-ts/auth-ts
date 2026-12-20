import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

const PASSWORD = "correct horse battery staple 9"

describe("a username on the example's database", () => {
  it("is set after an identity check, recased without one, and signs in", async () => {
    const browser = await openBrowser()
    const { authClient, database } = browser
    const userId = await browser.signUp("ada@example.test")
    const stored = async () =>
      (
        await database.query(
          `select "username", "displayUsername" from "users" where "id" = $1`,
          [userId]
        )
      ).rows[0]

    await authClient.startUsernameUpdate()
    await browser.verifyWithCode()
    await authClient.setNewUsername({ newUsername: "Ada_L" })
    await authClient.updateUser({ displayUsername: "ADA_L" })
    expect(await stored()).toEqual({
      username: "ada_l",
      displayUsername: "ADA_L"
    })

    await authClient.signOut()
    await authClient.signInWithPassword({
      username: "ada_l",
      password: PASSWORD
    })
    expect(await browser.userId()).toBe(userId)
  })
})
