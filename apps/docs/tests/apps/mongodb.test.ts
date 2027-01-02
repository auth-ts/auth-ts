import { expect, test } from "vitest"
import { createApp } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { startMongoDB } from "./helpers/databases"

test("signs in with Google, GitHub and a passkey on MongoDB", async () => {
  const { app, output } = await createApp(
    { email: false, google: true, github: true, passkey: true, database: "MongoDB" },
    { MONGODB_URI: await startMongoDB() }
  )

  expect(output).toContain("The collections and indexes are ready.")
  await app.start()
  const ada = await Visitor.open(app)
  await ada.addAuthenticator()
  await ada.go("/sign-in")

  await ada.answerProvider("google", false)
  await ada.press("Continue with Google")
  await ada.sees("That didn’t work: access_denied")
  expect(new URL(ada.page.url()).pathname).toBe("/sign-in")

  const requests = await ada.answerProvider("google")
  await ada.ready()
  await ada.press("Continue with Google")
  await ada.isSignedInAs("ada@gmail.com")
  expect(requests[0].searchParams.get("client_id")).toBe("google-client")

  expect(requests[0].searchParams.get("redirect_uri")).toBe(
    app.origin + "/api/auth/callback/google"
  )

  await ada.reload()
  await ada.isSignedInAs("ada@gmail.com")
  await ada.follow("Add a passkey")
  await ada.arrive("/add-passkey")
  await ada.press("Start")
  await ada.sees("First confirm it’s you.")
  // Only the provider that the account has.
  expect(await ada.page.getByRole("button").allTextContents()).toEqual(["Continue with Google"])
  await ada.press("Continue with Google")
  await ada.press("Create a passkey")
  await ada.send({ "A name for this passkey": "Laptop" }, "Save")
  await ada.sees("Passkeys: 1.")
  await ada.signOut()
  await ada.press("Sign in with a passkey")
  await ada.isSignedInAs("ada@gmail.com")
  await ada.signOut()
  await ada.press("Continue with Google")
  await ada.isSignedInAs("ada@gmail.com")
  await ada.sees("Passkeys: 1.")

  // An account without any email address.
  const octo = await Visitor.open(app)
  await octo.answerProvider("github")
  await octo.go("/sign-in")
  await octo.press("Continue with GitHub")
  await octo.isSignedInAs("Octo")
})
