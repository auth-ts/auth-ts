import { expect, test } from "vitest"
import { createApp } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { emailCode, emailLabel, signUpCode } from "./helpers/labels"

test("signs up and in by email on SQLite, which is the default", async () => {
  const { app } = await createApp({})
  await app.start()
  const ada = await Visitor.open(app)

  // Nobody is signed in yet.
  await ada.go("/account")
  await ada.arrive("/sign-in")
  await ada.follow("Create one")
  await ada.arrive("/sign-up")

  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  const code = await sent()
  expect(code).toMatch(/^\d{8}$/)
  await ada.send({ [signUpCode]: code === "00000000" ? "1" : "00000000" }, "Create account")
  await ada.hasMessage("incorrect_verification_code")
  await ada.send({ [signUpCode]: code }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  await ada.reload()
  await ada.isSignedInAs("ada@example.com")

  // The session is in the database, and not only in the server.
  await ada.restartApp()
  await ada.go("/account")
  await ada.isSignedInAs("ada@example.com")
  await ada.signOut()

  const sentAgain = app.expectCode("signin")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Send a code by email")
  const signInCode = await sentAgain()
  expect(signInCode).toMatch(/^[A-Z2-9]{8}$/)
  // People also type them like this.
  const typed = signInCode.toLowerCase().replace(/^.{4}/, "$& ")
  await ada.send({ [emailCode]: typed }, "Sign in")
  await ada.isSignedInAs("ada@example.com")

  // Someone else is still signed out.
  const grace = await Visitor.open(app)
  await grace.go("/account")
  await grace.arrive("/sign-in")
})
