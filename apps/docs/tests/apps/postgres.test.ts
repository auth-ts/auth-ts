import { expect, test } from "vitest"
import { createApp } from "./helpers/app"
import { createTOTP, Visitor } from "./helpers/browser"
import { createPostgresDatabase, postgresURL } from "./helpers/databases"
import { emailCode, emailLabel, newPassword, signUpCode } from "./helpers/labels"

test.skipIf(!postgresURL)("signs in with a password and a second step on Postgres", async () => {
  const { app } = await createApp(
    {
      email: false,
      password: true,
      username: true,
      twoFactor: true,
      twoFactorMethods: { totp: true, email: true, phone: false },
      database: "Postgres"
    },
    { DATABASE_URL: await createPostgresDatabase() }
  )

  await app.start()
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Continue")
  await ada.send({ [newPassword]: "correct horse battery" }, "Create account")
  await ada.isSignedInAs("ada@example.com")

  const signIn = (secret: string) =>
    ada.send(
      { "Email address or username": "ada@example.com", Password: secret },
      "Sign in with a password"
    )

  await ada.follow("Set it up")
  await ada.arrive("/set-up-two-factor")
  await ada.press("Start")
  const identityCode = app.expectCode("identity_verification")
  await ada.press("Send a code by email")
  await ada.send({ [emailCode]: await identityCode() }, "Confirm")
  await ada.press("Use an authenticator app")
  const key = await ada.page.locator("code").textContent()
  await ada.send({ "The 6 digits your app shows": createTOTP(key!, -1) }, "Turn on")
  const recoveryCodes = (await ada.page.locator("pre").textContent())!.split("\n")
  expect(recoveryCodes.length).toBeGreaterThan(1)
  await ada.follow("I saved them")
  await ada.isSignedInAs("ada@example.com")
  await ada.sees("Two-step verification is on.")
  await ada.signOut()

  await signIn("wrong horse battery")
  await expect.poll(() => ada.messages.length).toBe(1)
  await signIn("correct horse battery")
  await ada.arrive("/verify-two-factor")

  // The password alone isn't enough.
  await ada.go("/account")
  await ada.arrive("/sign-in")
  await ada.go("/verify-two-factor")
  // Each code works once, so this is the one after it.
  await ada.send({ "The 6 digits your app shows": createTOTP(key!) }, "Sign in")
  await ada.isSignedInAs("ada@example.com")
  await ada.signOut()

  await signIn("correct horse battery")
  await ada.arrive("/verify-two-factor")
  await ada.send({ "Or a recovery code": recoveryCodes[0] }, "Use a recovery code")
  await ada.isSignedInAs("ada@example.com")
  await ada.reload()
  await ada.isSignedInAs("ada@example.com")
})
