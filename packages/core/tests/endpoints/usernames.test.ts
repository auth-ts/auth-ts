import { describe, expect, it } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { action, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const passwords = () =>
  createTestServer({ password: { verifyPasswordStrength: () => true } })

const post = (
  server: TestServer,
  name: string,
  values: object = {},
  options: Parameters<typeof action>[2] = {}
) => server.auth.handler(action(name, values, options))

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { errorCode?: string }).errorCode
  ] as const

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function verifySignup(server: TestServer, email = EMAIL) {
  await post(server, "start_email_code_signin", { email })
  return post(server, "verify_email_code_signin_email_code", {
    code: lastCode(server)
  })
}

async function signUp(server: TestServer, username: string, email = EMAIL) {
  await verifySignup(server, email)
  const response = await post(server, "set_signup_password", {
    password: PASSWORD,
    username
  })
  expect(response.status, "sign up").toBe(200)
  return valuesOf<{ user: AuthUser; token: string }>(response)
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
      await errorOf(await post(server, "set_signup_password", body))
    ).toEqual([401, "invalid_signup_session_token"])
    await post(server, "start_email_code_signin", { email: EMAIL })
    expect(
      await errorOf(await post(server, "set_signup_password", body))
    ).toEqual([403, "email_address_not_verified"])
    expect(server.db.rows("users")).toHaveLength(0)
  })

  it("refuses a taken username in any case and leaves the sign-up open", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    await verifySignup(server, "grace@example.com")

    expect(
      await errorOf(
        await post(server, "set_signup_password", {
          password: PASSWORD,
          username: "ADA"
        })
      )
    ).toEqual([409, "username_taken"])
    const retried = await post(server, "set_signup_password", {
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
      post(server, "set_signup_password", { password: PASSWORD, username })

    expect(await errorOf(await setPassword("ada"))).toEqual([409, "conflict"])
    expect(await errorOf(await setPassword("ada_l"))).toEqual([
      401,
      "invalid_signup_session_token"
    ])
  })

  it("refuses a username outside the rules", async () => {
    const server = await passwords()
    await verifySignup(server)

    for (const username of ["ab", "a".repeat(32), "ada lovelace", "adä"]) {
      expect(
        await errorOf(
          await post(server, "set_signup_password", {
            password: PASSWORD,
            username
          })
        ),
        username
      ).toEqual([400, "invalid_username"])
    }
    expect(server.db.rows("users")).toHaveLength(0)
  })
})

describe("sign-in with a username", () => {
  it("signs in with the username in any case", async () => {
    const server = await passwords()
    const { user } = await signUp(server, "Ada")

    for (const username of ["ada", "ADA", " Ada "]) {
      const response = await post(server, "sign_in", {
        username,
        password: PASSWORD
      })
      expect(response.status, username).toBe(200)
      expect((await valuesOf<{ user: AuthUser }>(response)).user.id).toBe(
        user.id
      )
    }
  })

  it("fails as an email address does", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    const signIn = (body: object) =>
      post(server, "sign_in", { password: PASSWORD, ...body })

    expect(await errorOf(await signIn({ username: "grace" }))).toEqual(
      await errorOf(await signIn({ email: "grace@example.com" }))
    )
    expect(
      await errorOf(await signIn({ username: "ada", password: "wrong" }))
    ).toEqual(await errorOf(await signIn({ email: EMAIL, password: "wrong" })))
    expect(
      await errorOf(await signIn({ username: "ada", email: EMAIL }))
    ).toEqual([400, "invalid_field"])
    expect(await errorOf(await signIn({}))).toEqual([400, "invalid_field"])
  })

  it("shares the account's attempt limit with the email address", async () => {
    const server = await passwords()
    await signUp(server, "ada")
    const attempt = (body: object) =>
      post(server, "sign_in", { password: "wrong", ...body })

    for (let index = 0; index < 3; index++) await attempt({ username: "ada" })
    await attempt({ email: EMAIL })
    await attempt({ username: "ADA" })

    expect((await errorOf(await attempt({ email: EMAIL })))[1]).toBe(
      "rate_limited"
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
    post(server, "set_username_update_new_username", { newUsername }, { token })

  it("needs the identity check", async () => {
    const { server, token } = await signedUp()
    await post(server, "start_username_update", {}, { token })

    expect(await errorOf(await setNew(server, token, "grace"))).toEqual([
      403,
      "identity_not_verified"
    ])
    expect(userRow(server).username).toBe("ada")
  })

  it("moves sign-in to the new username once verified", async () => {
    const { server, token } = await signedUp()
    await startVerifiedAction(server, token, "start_username_update")

    const response = await setNew(server, token, "Grace")
    expect(response.status).toBe(200)
    expect(await valuesOf(response)).toMatchObject({
      username: "grace",
      displayUsername: "Grace"
    })
    const signIn = (username: string) =>
      post(server, "sign_in", { username, password: PASSWORD })
    expect((await signIn("grace")).status).toBe(200)
    expect(await errorOf(await signIn("ada"))).toEqual([404, "user_not_found"])
    expect(
      server.logCalls.find((call) => call.message === "usernameUpdateCompleted")
        ?.data
    ).toMatchObject({ userId: userRow(server).id })
  })

  it("refuses a taken username and leaves the update open", async () => {
    const { server, token } = await signedUp()
    await signUp(server, "grace", "grace@example.com")
    await startVerifiedAction(server, token, "start_username_update")

    expect(await errorOf(await setNew(server, token, "GRACE"))).toEqual([
      409,
      "username_taken"
    ])
    expect((await setNew(server, token, "ada_l")).status).toBe(200)
    expect(userRow(server).username).toBe("ada_l")
  })

  it("spends the update when another account takes the username at once", async () => {
    const { server, token } = await signedUp()
    await startVerifiedAction(server, token, "start_username_update")
    raceFor(server, "grace")

    expect(await errorOf(await setNew(server, token, "grace"))).toEqual([
      409,
      "conflict"
    ])
    expect(await errorOf(await setNew(server, token, "ada_l"))).toEqual([
      401,
      "invalid_username_update_session_token"
    ])
    expect(userRow(server).username).toBe("ada")
  })

  it("removes the username with null, after the check", async () => {
    const { server, token } = await signedUp()
    await post(server, "start_username_update", {}, { token })
    expect((await setNew(server, token, null)).status).toBe(403)

    await startVerifiedAction(server, token, "start_username_update")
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
    const { token } = await valuesOf<{ token: string }>(
      await post(server, "sign_in_as_guest")
    )

    expect(
      await errorOf(await post(server, "start_username_update", {}, { token }))
    ).toEqual([409, "guest_cannot_receive_code"])
  })

  it("is not served without passwords", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)

    expect(
      (await post(server, "start_username_update", {}, { token })).status
    ).toBe(404)
  })
})

describe("recasing the username", () => {
  it("changes only its capitals, without the identity check", async () => {
    const server = await passwords()
    const { token } = await signUp(server, "ada_lovelace")

    const response = await post(
      server,
      "update_user",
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
    const update = (body: object) =>
      post(server, "update_user", body, { token })

    expect(await errorOf(await update({ displayUsername: "Grace" }))).toEqual([
      400,
      "username_mismatch"
    ])
    expect(await errorOf(await update({ username: "grace" }))).toEqual([
      400,
      "invalid_field"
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
        await post(server, "update_user", { displayUsername: "Ada" }, { token })
      )
    ).toEqual([400, "username_mismatch"])
  })
})
