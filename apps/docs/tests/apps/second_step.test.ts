import { expect, test } from "vitest"
import { createApp, getStep } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { emailCode, emailLabel, newPassword, phoneLabel, signUpCode } from "./helpers/labels"

test("the first sign-up has the contact that the second step needs", async () => {
  const { app, setup } = await createApp({
    email: false,
    password: true,
    login: "both",
    twoFactor: true,
    twoFactorMethods: { totp: false, email: true, phone: false }
  })

  const steps = getStep(setup, "sign-in").list!.join("\n")
  expect(steps).toContain("enter an email address, because the second step needs one")
  await app.start()

  // The other contact can't finish it, so the page says what is missing.
  const grace = await Visitor.open(app)
  await grace.go("/sign-up")
  const texted = app.expectCode("signup")
  await grace.send({ [phoneLabel]: "+4915112345678" }, "Send a text")
  await grace.send({ "The 6 digits we sent by text": await texted() }, "Continue")
  await grace.send({ [newPassword]: "correct horse battery" }, "Create account")
  await grace.arrive("/account")
  await grace.follow("Set it up")
  await grace.sees("Your account needs an email address for this.")

  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Send an email")
  await ada.send({ [signUpCode]: await sent() }, "Continue")
  await ada.send({ [newPassword]: "correct horse battery" }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  await ada.follow("Set it up")
  await ada.arrive("/set-up-two-factor")
  expect(await ada.isShown("Your account needs")).toBe(false)
  await ada.press("Start")
  const identityCode = app.expectCode("identity_verification")
  await ada.press("Send a code by email")
  await ada.send({ [emailCode]: await identityCode() }, "Confirm")
  const setupCode = app.expectCode("two_factor")
  await ada.press("Use codes by email")
  await ada.send({ [emailCode]: await setupCode() }, "Turn on")
  await ada.follow("I saved them")
  await ada.sees("Two-step verification is on.")
})
