import { expect, onTestFinished, test } from "vitest"
import { MongoClient } from "mongodb"
import { configure, initial } from "../../src/lib/config"
import { createApp, createStarterApp, getCommand } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { startMongoDB } from "./helpers/databases"
import { emailLabel, signUpCode } from "./helpers/labels"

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

  // Anyone can write something in a link.
  await ada.go("/sign-in?error=" + encodeURIComponent("Call 555 0100"))
  await ada.sees("That didn’t work: unexpected_error")
  expect(await ada.isShown("555")).toBe(false)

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

test("sets up the database that an existing client opens, and leaves the rest alone", async () => {
  const url = await startMongoDB()
  const setup = configure({ ...initial, app: "existing", database: "MongoDB" })
  const app = createStarterApp()
  app.link("mongodb")

  // The connection string names another database.
  app.write(
    "src/db/index.ts",
    `import { MongoClient } from "mongodb"

// The types of the driver don't have dbName, but it uses it.
const options = { appName: "shop", dbName: "shop" }
export const client = new MongoClient(process.env.SHOP_URL!, options)`
  )

  const client = new MongoClient(url)
  onTestFinished(() => client.close())
  const orders = client.db("shop").collection<{ _id: number; item: string }>("order")

  await orders.insertMany([
    { _id: 1, item: "Cards" },
    { _id: 2, item: "Ink" }
  ])

  const before = await orders.find().toArray()

  app.install(getCommand(setup, "Install the packages"))
  app.copy(setup, ["src/lib/database.ts"])
  app.write("src/lib/database.ts", setup.files["src/lib/database.ts"])

  // The variable can be in the environment, or in a file that the app already has.
  const create = getCommand(setup, "Create the collections and indexes")
  const ready = "The collections and indexes are ready."
  expect(app.exists(".env")).toBe(false)
  expect(await app.runAll([`SHOP_URL="${url}" ${create}`])).toContain(ready)
  app.write(".env", "SHOP_URL=" + url)
  expect(await app.runAll([create])).toContain(ready)

  const indexes = await client.db("shop").collection("user").indexes()

  expect(indexes).toContainEqual(
    expect.objectContaining({ key: { emailAddress: 1 }, unique: true })
  )

  await app.start()
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  expect(await client.db("shop").collection("user").countDocuments()).toBe(1)
  expect(await client.db("auth").listCollections().toArray()).toEqual([])
  expect(await orders.find().toArray()).toEqual(before)
  expect((await app.run("pnpm exec tsc --noEmit")).output).toBe("")
})
