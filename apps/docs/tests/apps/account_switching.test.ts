import { expect, test } from "vitest"
import { createApp } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { emailLabel, newPassword, signUpCode } from "./helpers/labels"

async function signUp(visitor: Visitor, emailAddress: string): Promise<void> {
  await visitor.go("/sign-up")
  const sent = visitor.app.expectCode("signup")
  await visitor.send({ [emailLabel]: emailAddress }, "Continue")
  await visitor.send({ [signUpCode]: await sent() }, "Continue")
  await visitor.send({ [newPassword]: "correct horse battery" }, "Create account")
  await visitor.isSignedInAs(emailAddress)
}

test("an old tab can't change the account that another tab switched to", async () => {
  const { app } = await createApp({
    password: true,
    passkey: true,
    twoFactor: true,
    accountSwitching: true
  })

  await app.start()
  const account = await Visitor.open(app)
  await signUp(account, "ada@example.com")
  const passkey = await account.openTab("/add-passkey")
  const twoFactor = await account.openTab("/set-up-two-factor")

  // The same browser now also has this account, which becomes the active one.
  const other = await account.openTab("/sign-in")
  await signUp(other, "grace@example.com")

  for (const tab of [passkey, twoFactor]) {
    await tab.press("Start")
    await tab.hasMessage("invalid_session_token")
    expect(await tab.isShown("First confirm it’s you.")).toBe(false)
  }

  // It signs out the account it shows.
  await account.press("Sign out")
  await account.arrive("/sign-in")
  await other.reload()
  await other.isSignedInAs("grace@example.com")

  // A page that shows the active account goes on as usual.
  for (const tab of [passkey, twoFactor]) {
    await tab.reload()
    await tab.press("Start")
    await tab.sees("First confirm it’s you.")
  }

  await other.signOut()
})
