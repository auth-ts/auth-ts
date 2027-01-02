import { expect, test } from "vitest"
import { createApp } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { phoneCode, phoneLabel } from "./helpers/labels"

test("signs in by phone and with a passkey on the D1 of this computer", async () => {
  const { app, output } = await createApp({
    email: false,
    phone: true,
    passkey: true,
    database: "Cloudflare D1"
  })

  expect(output).toContain("✅")
  await app.start()
  const ada = await Visitor.open(app)
  await ada.addAuthenticator()
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [phoneLabel]: "+1 (415) 555-0123" }, "Continue")
  const code = await sent()
  expect(code).toMatch(/^\d{6}$/)
  await ada.send({ [phoneCode]: code }, "Create account")
  await ada.isSignedInAs("+14155550123")

  await ada.sees("Passkeys: 0.")
  await ada.follow("Add a passkey")
  await ada.arrive("/add-passkey")
  await ada.press("Start")
  const identityCode = app.expectCode("identity_verification")
  await ada.press("Send a code by text")
  await ada.send({ [phoneCode]: await identityCode() }, "Confirm")
  await ada.press("Create a passkey")
  await ada.send({ "A name for this passkey": "Laptop" }, "Save")
  await ada.isSignedInAs("+14155550123")
  await ada.sees("Passkeys: 1.")
  await ada.signOut()

  await ada.press("Sign in with a passkey")
  await ada.isSignedInAs("+14155550123")
  await ada.reload()
  await ada.isSignedInAs("+14155550123")
  await ada.signOut()

  const sentAgain = app.expectCode("signin")
  const label = ada.page.getByLabel(phoneLabel, { exact: true })

  // A number only gets one text in 30 seconds, which the instructions warn about.
  for (let asked = 0; (await label.count()) > 0; asked++) {
    if (asked > 0) await ada.page.waitForTimeout(3000)
    await ada.send({ [phoneLabel]: "+14155550123" }, "Send a code by text")
    await ada.page.waitForTimeout(500)
  }

  await ada.send({ [phoneCode]: await sentAgain() }, "Sign in")
  await ada.isSignedInAs("+14155550123")
})
