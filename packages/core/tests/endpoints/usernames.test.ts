import { describe, expect, it } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const passwords = () =>
  createTestServer({ password: { verifyPasswordStrength: () => true } })

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { code?: string }).code
  ] as const

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function verifySignup(server: TestServer, email = EMAIL) {
  await post(server, "/sign-in/send-code", { email })
  return post(server, "/sign-in/code", { code: lastCode(server) })
}

async function signUp(server: TestServer, username: string, email = EMAIL) {
  await verifySignup(server, email)
  const response = await post(server, "/sign-in/set-password", {
    password: PASSWORD,
    username
  })
  expect(response.status, "sign up").toBe(200)
  return (await response.json()) as { user: AuthUser; token: string }
}

function raceFor(server: TestServer, username: string) {
  const stop = beforeWrite(server.db, async (write) => {
    if (!("insert" in write || "update" in write)) return
    const input = "insert" in write ? write.insert : write.update
    const values = input.values as { username?: string | null }
    if (input.table !== "users" || values.username !== username) return
    stop()
    await insertUser(server.db, {
      email: "rival@example.com",
      username,
      displayUsername: username
    })
  })
}

const userRow = (server: TestServer, email = EMAIL) =>
  required(
    server.db.rows("users").find((user) => user.email === email),
    "stored user"
  )

describe("sign-up with a username", () => {
  it("stores it lowercase beside the username as typed", async () => {
    const server = await passwords()
    const { user } = await signUp(server, "  Ada_Lovelace ")

    expect(user).toMatchObject({
      username: "ada_lovelace",
      displayUsername: "Ada_Lovelace"
    })
    expect(userRow(server)).toMatchObject({
      username: "ada_lovelace",
      displayUsername: "Ada_Lovelace"
    })
  })

  it("is refused without a verified email address", async () => {
    const server = await passwords()
    const body = { password: PASSWORD, username: "ada" }

    expect(
      await errorOf(await post(server, "/sign-in/set-password", body))
    ).toEqual([401, "invalidCode"])
    await post(server, "/sign-in/send-code", { email: EMAIL })
    expect(
      await errorOf(await post(server, "/sign-in/set-password", body))
    ).toEqual([403, "emailNotVerified"])
    expect(server.db.rows("users")).toHaveLength(0)
  })

  it("refuses a taken username in any case and leaves the sign-up open", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    await verifySignup(server, "grace@example.com")

    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", {
          password: PASSWORD,
          username: "ADA"
        })
      )
    ).toEqual([409, "usernameTaken"])
    const retried = await post(server, "/sign-in/set-password", {
      password: PASSWORD,
      username: "grace"
    })
    expect(retried.status).toBe(200)
    expect(userRow(server, "grace@example.com").username).toBe("grace")
  })

  it("spends the sign-up when another account takes the username at once", async () => {
    const server = await passwords()
    await verifySignup(server)
    raceFor(server, "ada")
    const setPassword = (username: string) =>
      post(server, "/sign-in/set-password", { password: PASSWORD, username })

    expect(await errorOf(await setPassword("ada"))).toEqual([409, "conflict"])
    expect(await errorOf(await setPassword("ada_l"))).toEqual([
      401,
      "invalidCode"
    ])
  })

  it("refuses a username outside the rules", async () => {
    const server = await passwords()
    await verifySignup(server)

    for (const username of ["ab", "a".repeat(32), "ada lovelace", "adä"]) {
      expect(
        await errorOf(
          await post(server, "/sign-in/set-password", {
            password: PASSWORD,
            username
          })
        ),
        username
      ).toEqual([400, "invalidUsername"])
    }
    expect(server.db.rows("users")).toHaveLength(0)
  })
})

describe("sign-in with a username", () => {
  it("signs in with the username in any case", async () => {
    const server = await passwords()
    const { user } = await signUp(server, "Ada")

    for (const username of ["ada", "ADA", " Ada "]) {
      const response = await post(server, "/sign-in/password", {
        username,
        password: PASSWORD
      })
      expect(response.status, username).toBe(200)
      expect(((await response.json()) as { user: AuthUser }).user.id).toBe(
        user.id
      )
    }
  })

  it("fails as an email address does", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    const signIn = (body: object) =>
      post(server, "/sign-in/password", { password: PASSWORD, ...body })

    expect(await errorOf(await signIn({ username: "grace" }))).toEqual(
      await errorOf(await signIn({ email: "grace@example.com" }))
    )
    expect(
      await errorOf(await signIn({ username: "ada", password: "wrong" }))
    ).toEqual(await errorOf(await signIn({ email: EMAIL, password: "wrong" })))
    expect(
      await errorOf(await signIn({ username: "ada", email: EMAIL }))
    ).toEqual([400, "invalidField"])
    expect(await errorOf(await signIn({}))).toEqual([400, "invalidField"])
  })

  it("shares the account's attempt limit with the email address", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    const attempt = (body: object) =>
      post(server, "/sign-in/password", { password: "wrong", ...body })

    for (let index = 0; index < 3; index++) await attempt({ username: "ada" })
    await attempt({ email: EMAIL })
    await attempt({ username: "ADA" })

    expect((await errorOf(await attempt({ email: EMAIL })))[1]).toBe(
      "rateLimited"
    )
  })
})

describe("changing the username", () => {
  async function signedUp(username = "ada") {
    const server = await passwords()
    const { token } = await signUp(server, username)
    return { server, token }
  }

  const setNew = (server: TestServer, token: string, newUsername: unknown) =>
    post(
      server,
      "/user/update-username/set-new-username",
      { newUsername },
      { token }
    )

  it("needs the identity check", async () => {
    const { server, token } = await signedUp()
    await post(server, "/user/update-username/start", {}, { token })

    expect(await errorOf(await setNew(server, token, "grace"))).toEqual([
      403,
      "verificationRequired"
    ])
    expect(userRow(server).username).toBe("ada")
  })

  it("moves sign-in to the new username once verified", async () => {
    const { server, token } = await signedUp()
    await startVerifiedAction(server, token, "/user/update-username/start")

    const response = await setNew(server, token, "Grace")
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      username: "grace",
      displayUsername: "Grace"
    })
    const signIn = (username: string) =>
      post(server, "/sign-in/password", { username, password: PASSWORD })
    expect((await signIn("grace")).status).toBe(200)
    expect(await errorOf(await signIn("ada"))).toEqual([404, "userNotFound"])
    expect(
      server.logCalls.find((call) => call.message === "usernameUpdateCompleted")
        ?.data
    ).toMatchObject({ userId: userRow(server).id })
  })

  it("refuses a taken username and leaves the update open", async () => {
    const { server, token } = await signedUp()
    await signUp(server, "grace", "grace@example.com")
    await startVerifiedAction(server, token, "/user/update-username/start")

    expect(await errorOf(await setNew(server, token, "GRACE"))).toEqual([
      409,
      "usernameTaken"
    ])
    expect((await setNew(server, token, "ada_l")).status).toBe(200)
    expect(userRow(server).username).toBe("ada_l")
  })

  it("spends the update when another account takes the username at once", async () => {
    const { server, token } = await signedUp()
    await startVerifiedAction(server, token, "/user/update-username/start")
    raceFor(server, "grace")

    expect(await errorOf(await setNew(server, token, "grace"))).toEqual([
      409,
      "conflict"
    ])
    expect(await errorOf(await setNew(server, token, "ada_l"))).toEqual([
      401,
      "invalidCode"
    ])
    expect(userRow(server).username).toBe("ada")
  })

  it("removes the username with null, after the check", async () => {
    const { server, token } = await signedUp()
    await post(server, "/user/update-username/start", {}, { token })
    expect((await setNew(server, token, null)).status).toBe(403)

    await startVerifiedAction(server, token, "/user/update-username/start")
    expect((await setNew(server, token, null)).status).toBe(200)
    expect(userRow(server)).toMatchObject({
      username: null,
      displayUsername: null
    })
  })

  it("refuses a guest, who has nowhere to send a code", async () => {
    const server = await createTestServer({
      guest: true,
      password: { verifyPasswordStrength: () => true }
    })
    const { token } = (await (await post(server, "/sign-in/guest")).json()) as {
      token: string
    }

    expect(
      await errorOf(
        await post(server, "/user/update-username/start", {}, { token })
      )
    ).toEqual([409, "guestCannotReceiveCode"])
  })

  it("is not served without passwords", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)

    expect(
      (await post(server, "/user/update-username/start", {}, { token })).status
    ).toBe(404)
  })
})

describe("recasing the username", () => {
  it("changes only its capitals, without the identity check", async () => {
    const server = await passwords()
    const { token } = await signUp(server, "ada_lovelace")

    const response = await post(
      server,
      "/user",
      { displayUsername: "Ada_Lovelace" },
      { token }
    )
    expect(response.status).toBe(200)
    expect(userRow(server)).toMatchObject({
      username: "ada_lovelace",
      displayUsername: "Ada_Lovelace"
    })
  })

  it("refuses a display username that is another username", async () => {
    const server = await passwords()
    const { token } = await signUp(server, "ada")
    const update = (body: object) => post(server, "/user", body, { token })

    expect(await errorOf(await update({ displayUsername: "Grace" }))).toEqual([
      400,
      "usernameMismatch"
    ])
    expect(await errorOf(await update({ username: "grace" }))).toEqual([
      400,
      "invalidField"
    ])
    expect(userRow(server)).toMatchObject({
      username: "ada",
      displayUsername: "ada"
    })
  })

  it("refuses a display username on an account without one", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)

    expect(
      await errorOf(
        await post(server, "/user", { displayUsername: "Ada" }, { token })
      )
    ).toEqual([400, "usernameMismatch"])
  })
})
