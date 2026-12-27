import { expect, test } from "vitest"
import { createSharedServer, type Server } from "../src/server"
import {
  getUser,
  getUserByEmailAddress,
  getUserByPhoneNumber,
  getUserByUsername,
  type User
} from "../src/user"
import { ItemNotFoundError } from "../src/errors"
import { createTestApp, expectOk, signUp } from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"

test.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("every way to find a user returns the same one, on %s", async (_, createDatabase) => {
  const app = await createTestApp({
    phoneNumber: true,
    username: true,
    allowPasskeyOnly: true,
    twoFactor: { methods: ["email_code"] },
    createDatabase
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username: "Davey" }))

  await app.database.query(
    `UPDATE user SET phone_number = '${phoneNumber}', name = 'Ada', picture = 'https://example.com/a.png', two_factor_enabled = TRUE, created_at = 100, updated_at = 200 WHERE id = '${userId}'`
  )

  const send = async () => {}

  const server = createSharedServer({
    database: app.database.database,
    username: {},
    emailAddress: {
      sendSignupEmailAddressVerificationCodeEmail: send,
      sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
      sendIdentityVerificationEmailCode: send
    },
    phoneNumber: {
      sendSignupPhoneNumberVerificationCode: send,
      sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
      sendIdentityVerificationPhoneCode: send
    },
    passkey: { allowPasskeyOnly: true },
    password: {
      sendPasswordResetEmailCodeEmail: send,
      twoFactor: { sendTwoFactorEmailCode: send }
    }
  }) as Server

  const user = await getUser(server, userId)

  expect(user).toEqual({
    id: userId,
    emailAddress,
    phoneNumber,
    username: "davey",
    displayUsername: "Davey",
    name: "Ada",
    picture: "https://example.com/a.png",
    passwordHash: expect.any(Uint8Array),
    passwordSalt: expect.any(Uint8Array),
    passkeyOnly: false,
    twoFactorEnabled: true,
    createdAt: new Date(100_000),
    updatedAt: new Date(200_000)
  } satisfies User)

  expect(user.passwordHash).toHaveLength(32)
  expect(user.passwordHash).not.toEqual(user.passwordSalt)
  expect(await getUserByEmailAddress(server, emailAddress)).toEqual(user)
  expect(await getUserByPhoneNumber(server, phoneNumber)).toEqual(user)
  expect(await getUserByUsername(server, "DAVEY")).toEqual(user)
  await expect(getUserByUsername(server, "someone")).rejects.toThrow(ItemNotFoundError)
  await app.database.close()
})

test("what an app doesn't have is empty", async () => {
  const app = await createTestApp({ methods: ["signinCode"] })
  const userId = await signUp(app, app.openBrowser(), { password: null })

  expect(await app.auth.getUser(userId)).toEqual({
    id: userId,
    emailAddress,
    phoneNumber: null,
    username: null,
    displayUsername: null,
    name: null,
    picture: null,
    hasPassword: false,
    passkeyOnly: false,
    twoFactorEnabled: false,
    createdAt: expect.any(Date),
    updatedAt: expect.any(Date)
  })
})
