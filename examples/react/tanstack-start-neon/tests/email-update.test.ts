import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

async function failFirstDelivery() {
  const browser = await openBrowser()
  const { authClient } = browser
  await browser.signUp("ada@example.test")
  await authClient.startEmailUpdate()
  await authClient.sendIdentityCode()
  await authClient.verifyIdentity({ code: browser.code() })

  browser.delivery.failing = true
  await expect(
    authClient.setNewEmailAddress({ newEmailAddress: "new@example.test" })
  ).rejects.toMatchObject({ code: "internalError" })
  browser.delivery.failing = false
  await expect(
    authClient.setNewEmailAddress({ newEmailAddress: "new@example.test" })
  ).rejects.toMatchObject({ code: "newEmailAddressAlreadySet" })

  return browser
}

describe("an email update whose first code was not delivered", () => {
  it("finishes after a resend", async () => {
    const browser = await failFirstDelivery()

    await browser.authClient.sendEmailUpdateCode()
    const user = await browser.authClient.verifyEmailUpdate({
      code: browser.code()
    })

    expect(user.emailAddress).toBe("new@example.test")
  })

  it("cancels, and the next update starts clean", async () => {
    const { authClient } = await failFirstDelivery()

    await authClient.cancelEmailUpdate()

    await authClient.startEmailUpdate()
    await expect(authClient.sendEmailUpdateCode()).rejects.toMatchObject({
      code: "verificationRequired"
    })
  })
})
