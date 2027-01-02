import { rmSync } from "node:fs"
import { expect, test } from "vitest"
import { configure, initial } from "../../src/lib/config"
import { createApp } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { emailLabel, newPassword, signUpCode } from "./helpers/labels"

test("signs in to the account that was made before sign-up was closed", async () => {
  const choices = { password: true }
  const { app } = await createApp(choices)
  await app.start()
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Continue")
  await ada.send({ [newPassword]: "correct horse battery" }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  await ada.signOut()

  // Now like the instructions say.
  const closed = configure({ ...initial, ...choices, allowSignup: false })
  expect(Object.keys(closed.files)).not.toContain("src/routes/sign-up.tsx")
  for (const path of ["src/lib/auth.ts", "src/routes/sign-in.tsx"])
    app.write(path, closed.files[path])
  rmSync(app.path("src/routes/sign-up.tsx"))
  await ada.restartApp()

  await ada.go("/sign-in")
  expect(await ada.isShown("Create one")).toBe(false)

  await ada.send(
    { [emailLabel]: "ada@example.com", Password: "correct horse battery" },
    "Sign in with a password"
  )

  await ada.isSignedInAs("ada@example.com")
  await ada.signOut()

  const response = await ada.page.evaluate(async () => {
    const response = await fetch("/api/auth/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start_signup", values: { emailAddress: "eve@example.com" } })
    })

    return await response.text()
  })

  expect(response).toContain("signup_not_allowed")
})
