import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

describe("signing out of all devices after a password change", () => {
  it("ends every session, this device's included", async () => {
    const browser = await openBrowser()
    const { authClient, database } = browser
    const userId = await browser.signUp("ada@example.test")
    await database
      .prepare(
        `insert into "sessions" ("userId", "secretHash") values (?, 'another-device')`
      )
      .bind(userId)
      .run()
    await authClient.startPasswordUpdate()
    await authClient.sendIdentityCode()
    await authClient.verifyIdentity({ code: browser.code() })
    await authClient.setPasswordUpdateNewPassword({
      newPassword: "a different horse battery staple 7"
    })
    const sessions = () =>
      database
        .prepare(`select "id" from "sessions" where "userId" = ?`)
        .bind(userId)
        .all()
        .then(({ results }) => results.length)
    expect(await sessions()).toBe(2)

    await authClient.signOut({ scope: "global" })

    expect(await sessions()).toBe(0)
    expect(await authClient.getToken()).toBeNull()
  })

  it("leaves the other accounts here signed in", async () => {
    const browser = await openBrowser()
    const { authClient, database } = browser
    const ada = await browser.signUp("ada@example.test")
    await database
      .prepare(
        `insert into "sessions" ("userId", "secretHash") values (?, 'another-device')`
      )
      .bind(ada)
      .run()
    const grace = await browser.signUp("grace@example.test")
    await authClient.startPasswordUpdate()
    await authClient.sendIdentityCode()
    await authClient.verifyIdentity({ code: browser.code() })
    await authClient.setPasswordUpdateNewPassword({
      newPassword: "a different horse battery staple 7"
    })
    const sessions = (userId: string) =>
      database
        .prepare(`select "id" from "sessions" where "userId" = ?`)
        .bind(userId)
        .all()
        .then(({ results }) => results.length)
    expect(await sessions(ada)).toBe(2)

    await authClient.signOut({ scope: "global", userId: grace })

    expect(await sessions(grace)).toBe(0)
    expect(await sessions(ada)).toBe(2)
    expect(await browser.userId()).toBe(ada)
  })
})
