import { describe, expect, test, vi } from "vitest"
import { type AuthOptions, createAuth } from "../src/index"
import { createSharedServer } from "../src/server"
import { createTestApp, expectOk, signUp, type TestApp } from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const send = async (): Promise<void> => {}

// The types make sure that each function is in the right option.
const rightOptions = {
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send,
    sendSignedInNotificationEmail: send,
    sendEmailAddressUpdatedNotificationEmail: send,
    sendEmailAddressRemovedNotificationEmail: send,
    sendRecoveryCodesGeneratedNotificationEmail: send,
    sendOAuthAccountConnectedNotificationEmail: send,
    sendOAuthAccountDisconnectedNotificationEmail: send
  },
  phoneNumber: {
    sendSignupPhoneNumberVerificationCode: send,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
    sendIdentityVerificationPhoneCode: send
  },
  password: {
    sendPasswordResetEmailCodeEmail: send,
    sendPasswordResetPhoneCode: send,
    sendPasswordUpdatedEmail: send,
    sendPasswordRemovedEmail: send
  },
  passkey: {
    sendPasskeyRegisteredNotificationEmail: send,
    sendPasskeyDeletedNotificationEmail: send,
    sendPasskeyOnlyUpdatedNotificationEmail: send,
    sendAccountRecoveredNotificationEmail: send
  },
  signinCode: { sendSigninEmailCode: send, sendSigninPhoneCode: send }
} satisfies Omit<AuthOptions, "database">

type OptionName = keyof typeof rightOptions
const optionNames = Object.keys(rightOptions) as OptionName[]

const senders = optionNames.flatMap((optionName) =>
  Object.keys(rightOptions[optionName]).map((name) => ({ name, optionName }))
)

// Every function in every option, except for the ones left out.
function getSenders(leftOut: (optionName: OptionName, name: string) => boolean) {
  const calls: string[] = []

  const options = Object.fromEntries(
    optionNames.map((optionName) => [
      optionName,
      Object.fromEntries(
        senders
          .filter(({ name }) => !leftOut(optionName, name))
          .map(({ name }) => [name, async () => void calls.push(`${optionName}.${name}`)])
      )
    ])
  )

  const server = createSharedServer({
    ...options,
    database: new DocumentDatabase()
  } as unknown as AuthOptions)

  return { calls, sent: { ...server.emails, ...server.phoneMessages } as Record<string, any> }
}

test("uses each function from its own option, whatever the others have", async () => {
  const { calls, sent } = getSenders(() => false)
  expect(Object.keys(sent).toSorted()).toEqual(senders.map(({ name }) => name).toSorted())

  for (const { name, optionName } of senders) {
    await sent[name]()
    expect(calls.splice(0)).toEqual([`${optionName}.${name}`])
  }
})

test("ignores functions that are only in other options", () => {
  // createAuth refuses a setup like this one without them.
  const required = ["sendIdentityVerificationEmailCode", "sendIdentityVerificationPhoneCode"]

  const isRight = (optionName: OptionName, name: string) =>
    name in rightOptions[optionName] && !required.includes(name)

  expect(Object.keys(getSenders(isRight).sent)).toEqual(required)
})

test("a function can use the other fields of its option", async () => {
  const sent: string[] = []

  const signinCode = {
    from: "codes@example.com",
    async sendSigninEmailCode(emailAddress: string, emailCode: string) {
      sent.push(`${this.from} ${emailAddress} ${emailCode}`)
    }
  }

  const { emails } = createSharedServer({
    database: new DocumentDatabase(),
    emailAddress: rightOptions.emailAddress,
    signinCode
  })

  await emails.sendSigninEmailCode(emailAddress, "123456")
  expect(sent).toEqual(["codes@example.com user@example.com 123456"])
})

test("two-step verification can't use an identity check in the wrong option", () => {
  const { sendIdentityVerificationEmailCode, ...withoutIdentityCheck } = rightOptions.emailAddress

  expect(() =>
    createAuth({
      database: new DocumentDatabase(),
      emailAddress: withoutIdentityCheck,
      password: {
        ...rightOptions.password,
        sendIdentityVerificationEmailCode,
        twoFactor: { totp: { issuer: "Example", encryptionKey: "a".repeat(32) } }
      }
    } as unknown as AuthOptions)
  ).toThrow("password.twoFactor needs sendIdentityVerificationEmailCode")
})

const cases = [
  {
    name: "sendSigninEmailCode",
    optionName: "signinCode",
    wrongOptionName: "password",
    action: "start_email_code_signin",
    values: { emailAddress }
  },
  {
    name: "sendSigninPhoneCode",
    optionName: "signinCode",
    wrongOptionName: "password",
    action: "start_phone_code_signin",
    values: { phoneNumber }
  },
  {
    name: "sendPasswordResetEmailCodeEmail",
    optionName: "password",
    wrongOptionName: "signinCode",
    action: "start_password_reset",
    values: { emailAddress }
  },
  {
    name: "sendPasswordResetPhoneCode",
    optionName: "password",
    wrongOptionName: "signinCode",
    action: "start_password_reset",
    values: { phoneNumber }
  }
] as const

describe.each(cases)("$name in $wrongOptionName", (sender) => {
  const { name, optionName, wrongOptionName, action, values } = sender

  async function createApp({ isOnlyMisplaced }: { isOnlyMisplaced: boolean }) {
    const misplaced = vi.fn(send)

    const app = await createTestApp({
      phoneNumber: true,
      changeOptions(options) {
        const changed = {
          ...options,
          [optionName]: { ...options[optionName] },
          [wrongOptionName]: { ...options[wrongOptionName], [name]: misplaced }
        } as unknown as Record<string, Record<string, unknown>>

        if (isOnlyMisplaced) {
          delete changed[optionName]![name]
        }

        return changed as unknown as AuthOptions
      }
    })

    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress })
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    return { app, misplaced }
  }

  const start = (app: TestApp) => app.openBrowser().run(action, values as any)

  test("doesn't turn the action on", async () => {
    const { app, misplaced } = await createApp({ isOnlyMisplaced: true })
    await expect(start(app)).rejects.toThrow("400")
    expect(misplaced).not.toHaveBeenCalled()
  })

  test("doesn't replace the one in the right option", async () => {
    const { app, misplaced } = await createApp({ isOnlyMisplaced: false })
    await expectOk(start(app))
    expect(app.lastCode(name)).toBeTruthy()
    expect(misplaced).not.toHaveBeenCalled()
  })
})

test("a misplaced function doesn't let people sign up with an email address", async () => {
  const app = await createTestApp({
    methods: ["signinCode"],
    phoneNumber: true,
    changeOptions: (options) =>
      ({
        ...options,
        emailAddress: { ...options.emailAddress, sendSigninEmailCode: send },
        signinCode: { sendSigninPhoneCode: send }
      }) as unknown as AuthOptions
  })

  await expect(app.openBrowser().run("start_signup", { emailAddress })).rejects.toThrow("400")
  await expectOk(app.openBrowser().run("start_signup", { phoneNumber }))
})
