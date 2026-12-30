import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import type { ActionName } from "../src/action_definitions"
import { SQLDatabase } from "../src/sql_database"
import type * as EmailAddressVerification from "../src/email_address_verification"
import { argon2idKey } from "../src/hashing"
import type * as PhoneCode from "../src/phone_code"
import { Semaphore } from "../src/semaphore"
import {
  advanceTime,
  type Browser,
  createTestApp,
  type EmailType,
  expectOk,
  minute,
  password,
  type TestApp,
  type TextType,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createDrizzleStablePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { singleSteps } from "./helpers/steps"

const newEmailAddress = "new@example.com"
const newPhoneNumber = "+14155550199"

type SendAction = Extract<ActionName, `send_${string}_verification_code`>
type VerifyAction = Extract<ActionName, `verify_${string}_verification_code`>

interface Flow {
  type: EmailType | TextType
  phone: boolean
  length: number
  action: string
  codeAction: string
  prepare(app: TestApp, browser: Browser, phoneAccount: boolean): Promise<void>
  sendFirst(browser: Browser): Promise<string>
  send: SendAction
  verify: VerifyAction
  cancel: "cancel_signup" | "cancel_email_address_update" | "cancel_phone_number_update"
  superseded: "incorrect_verification_code" | "conflict"
  validate(app: TestApp, browser: Browser): Promise<object>
  finish(browser: Browser): Promise<void>
}

async function signUp(app: TestApp, browser: Browser, phoneAccount: boolean): Promise<void> {
  await (phoneAccount
    ? verifySignupPhoneNumber(app, browser, "+14155550123")
    : verifySignupEmailAddress(app, browser, "user@example.com"))

  await expectOk(browser.run("set_signup_password", { password }))
}

const flows: Record<string, Flow> = {
  "an email sign-up": {
    type: "sendSignupEmailAddressVerificationCodeEmail",
    phone: false,
    length: 8,
    action: "signup",
    codeAction: "signup",
    prepare: async () => {},
    sendFirst: (browser) => browser.run("start_signup", { emailAddress: newEmailAddress }),
    send: "send_signup_email_address_verification_code",
    verify: "verify_signup_email_address_verification_code",
    cancel: "cancel_signup",
    superseded: "incorrect_verification_code",
    validate: async (app, browser) =>
      (await app.auth.validateRequestSignupSessionToken(browser.openPage())).signupSession,
    finish: (browser) => expectOk(browser.run("set_signup_password", { password }))
  },
  "a phone sign-up": {
    type: "sendSignupPhoneNumberVerificationCode",
    phone: true,
    length: 6,
    action: "phone_number_signup",
    codeAction: "phone_number_verification_code",
    prepare: async () => {},
    sendFirst: (browser) => browser.run("start_signup", { phoneNumber: newPhoneNumber }),
    send: "send_signup_phone_number_verification_code",
    verify: "verify_signup_phone_number_verification_code",
    cancel: "cancel_signup",
    superseded: "incorrect_verification_code",
    validate: async (app, browser) =>
      (await app.auth.validateRequestSignupSessionToken(browser.openPage())).signupSession,
    finish: (browser) => expectOk(browser.run("set_signup_password", { password }))
  },
  "a new email address": {
    type: "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail",
    phone: false,
    length: 8,
    action: "email_address_update",
    codeAction: "email_address_update",
    async prepare(app, browser, phoneAccount) {
      await signUp(app, browser, phoneAccount)
      await expectOk(browser.run("start_email_address_update"))
      await expectOk(browser.run("verify_email_address_update_user_password", { password }))
    },
    sendFirst: (browser) =>
      browser.run("set_email_address_update_new_email_address", { newEmailAddress }),
    send: "send_email_address_update_new_email_address_verification_code",
    verify: "verify_email_address_update_new_email_address_verification_code",
    cancel: "cancel_email_address_update",
    superseded: "conflict",
    validate: async (app, browser) =>
      (await app.auth.validateRequestEmailAddressUpdateSessionToken(browser.openPage()))
        .emailAddressUpdateSession,
    finish: async () => {}
  },
  "a new phone number": {
    type: "sendPhoneNumberUpdateNewPhoneNumberVerificationCode",
    phone: true,
    length: 6,
    action: "phone_number_update",
    codeAction: "phone_number_verification_code",
    async prepare(app, browser, phoneAccount) {
      await signUp(app, browser, phoneAccount)
      await expectOk(browser.run("start_phone_number_update"))
      await expectOk(browser.run("verify_phone_number_update_user_password", { password }))
    },
    sendFirst: (browser) =>
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber }),
    send: "send_phone_number_update_new_phone_number_verification_code",
    verify: "verify_phone_number_update_new_phone_number_verification_code",
    cancel: "cancel_phone_number_update",
    superseded: "conflict",
    validate: async (app, browser) =>
      (await app.auth.validateRequestPhoneNumberUpdateSessionToken(browser.openPage()))
        .phoneNumberUpdateSession,
    finish: async () => {}
  }
}

const databases = {
  SQLite: { createDatabase: createSQLiteDatabase, names: {} },
  D1: { createDatabase: createDrizzleD1Database, names: { plural: true, camelCase: true } },
  Postgres: { createDatabase: createDrizzlePostgresDatabase, names: { camelCase: true } },
  "Postgres on stable Drizzle": {
    createDatabase: createDrizzleStablePostgresDatabase,
    names: { plural: true }
  }
}

const cases = Object.entries(databases).flatMap(([name, options]) =>
  Object.entries(flows).flatMap(([flowName, flow]) =>
    [true, false].map((both) => ({
      ...options,
      flow,
      both,
      text: `${flowName} on ${name}, with ${both ? "both contacts" : "one contact"}`
    }))
  )
)

test("codes have eight digits by email and six by text", async () => {
  const { generateEmailAddressVerificationCode } = await vi.importActual<
    typeof EmailAddressVerification
  >("../src/email_address_verification")

  const { generatePhoneCode } = await vi.importActual<typeof PhoneCode>("../src/phone_code")

  for (let index = 0; index < 100; index++) {
    expect(generateEmailAddressVerificationCode()).toMatch(/^\d{8}$/)
    expect(generatePhoneCode()).toMatch(/^\d{6}$/)
  }

  vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => array)
  expect(generateEmailAddressVerificationCode()).toBe("00000000")
  expect(generatePhoneCode()).toBe("000000")
})

describe.each(cases)("$text", ({ createDatabase, names, flow, both }) => {
  let app: TestApp
  let browser: Browser

  beforeEach(async () => {
    advanceTime(0)

    app = await createTestApp({
      methods: ["password", "signinCode"],
      emailAddress: both || !flow.phone,
      phoneNumber: both || flow.phone,
      notices: false,
      logs: {
        actionResult: true,
        requestEmail: true,
        requestPhoneMessage: true,
        requestEvent: true
      },
      createDatabase,
      names
    })

    browser = app.openBrowser()
    await flow.prepare(app, browser, !both && flow.phone)
  })

  afterEach(() => app.database.close())

  const verify = (verificationCode: string) => browser.run(flow.verify, { verificationCode })

  const getMessages = () =>
    [...app.emails, ...app.texts]
      .filter(({ type }) => type === flow.type)
      .map(({ value }) => value!)

  async function getRow(action: string) {
    const rows = await app.database.query(
      `SELECT code_hash, code_salt, expires_at FROM verification WHERE action = '${action}'`
    )

    expect(rows).toHaveLength(1)
    const [hash, salt, expiresAt] = Object.values(rows[0]!)

    return {
      hash: new Uint8Array(hash as Uint8Array),
      salt: new Uint8Array(salt as Uint8Array),
      expiresAt: Number(expiresAt)
    }
  }

  test("only a hash of the code is stored", async () => {
    await expectOk(flow.sendFirst(browser))
    const code = app.lastCode(flow.type)
    expect(code).toMatch(new RegExp(`^\\d{${flow.length}}$`))

    const { hash, salt } = await getRow(flow.codeAction)
    expect(salt).toHaveLength(32)
    expect(hash).toEqual(await argon2idKey(code, salt))

    const rows = await app.database.query("SELECT * FROM verification")

    for (const row of rows) {
      expect(Object.keys(row)).not.toContain("code")

      for (const value of Object.values(row)) {
        if (typeof value === "string" || value instanceof Uint8Array) {
          expect(Buffer.from(value as string).includes(code)).toBe(false)
        }
      }
    }

    const session = await flow.validate(app, browser)
    const values = Object.values(session)
    expect(values).not.toContain(code)
    expect(values).not.toContainEqual(hash)
    expect(values).not.toContainEqual(salt)
    expect(Object.keys(session).filter((key) => /(Code|Hash|Salt)$/.test(key))).toEqual([])

    expect(await verify("x")).toBe("incorrect_verification_code")
    await expectOk(verify(code))
    expect(app.logs.map(({ type }) => type)).toContain("action_success_result")
    expect(JSON.stringify(app.logs)).not.toMatch(new RegExp(`\\b${code}\\b`))
  })

  test("sending it again replaces it without more time", async () => {
    await expectOk(flow.sendFirst(browser))
    const first = await getRow(flow.codeAction)
    const firstCode = app.lastCode(flow.type)
    const { expiresAt } = await getRow(flow.action)
    advanceTime(minute)
    await expectOk(browser.run(flow.send))

    const second = await getRow(flow.codeAction)
    expect(app.lastCode(flow.type)).not.toBe(firstCode)
    expect(second.hash).not.toEqual(first.hash)
    expect(second.salt).not.toEqual(first.salt)
    expect(second.expiresAt).toBe(first.expiresAt)
    expect((await getRow(flow.action)).expiresAt).toBe(expiresAt)

    expect(await verify(firstCode)).toBe("incorrect_verification_code")
    await expectOk(verify(app.lastCode(flow.type)))
    await flow.finish(browser)
    expect(await app.database.count("verification")).toBe(0)
  })

  test("it expires", async () => {
    await expectOk(flow.sendFirst(browser))

    if (flow.phone) {
      advanceTime(10 * minute)
      expect(await verify(app.lastCode(flow.type))).toBe("incorrect_verification_code")
      advanceTime(45 * minute)
    } else {
      advanceTime(55 * minute)
    }

    await expectOk(browser.run(flow.send))
    advanceTime(5 * minute)
    expect(await verify(app.lastCode(flow.type))).toMatch(/^invalid_(\w+_)?session_token$/)
  })

  test("a new one doesn't bring back attempts, and there's a limit to them", async () => {
    await expectOk(flow.sendFirst(browser))
    const hash = vi.spyOn(Semaphore.prototype, "acquire")

    if (flow.phone) {
      expect(await browser.run(flow.send)).toBe("rate_limited")
      expect(hash).not.toHaveBeenCalled()
      advanceTime(minute / 2)
    }

    for (let attempt = 0; attempt < (flow.phone ? 3 : 5); attempt++) {
      expect(await verify("x")).toBe("incorrect_verification_code")
    }

    await expectOk(browser.run(flow.send))
    hash.mockClear()
    expect(await verify(app.lastCode(flow.type))).toBe("rate_limited")
    expect(hash).not.toHaveBeenCalled()

    advanceTime(minute / 2)
    await expectOk(browser.run(flow.send))

    if (!flow.phone) {
      await expectOk(browser.run(flow.send))
      await expectOk(browser.run(flow.send))
    }

    advanceTime(5 * minute)
    hash.mockClear()
    const { hash: lastHash } = await getRow(flow.codeAction)
    expect(await browser.run(flow.send)).toBe("rate_limited")
    expect(hash).not.toHaveBeenCalled()
    expect((await getRow(flow.codeAction)).hash).toEqual(lastHash)
    expect(getMessages()).toHaveLength(flow.phone ? 3 : 5)

    if (flow.phone) {
      expect(await verify(app.lastCode(flow.type))).toBe("rate_limited")
    } else {
      await expectOk(verify(app.lastCode(flow.type)))
    }
  })

  test("a failed delivery can be tried again", async () => {
    app.failingMessages.add(flow.type)
    expect(await flow.sendFirst(browser)).toBe("unexpected_error")
    app.failingMessages.clear()
    advanceTime(minute)

    // Starting a sign-up only returns its session once the code is sent.
    await expectOk(
      flow.action.endsWith("signup") ? flow.sendFirst(browser) : browser.run(flow.send)
    )

    await expectOk(verify(app.lastCode(flow.type)))
  })

  test("a failed delivery replaces the code from before", async () => {
    await expectOk(flow.sendFirst(browser))
    const code = app.lastCode(flow.type)
    app.failingMessages.add(flow.type)
    advanceTime(minute)
    expect(await browser.run(flow.send)).toBe("unexpected_error")
    expect(await verify(code)).toBe("incorrect_verification_code")
    app.failingMessages.clear()
    advanceTime(minute)
    await expectOk(browser.run(flow.send))
    await expectOk(verify(app.lastCode(flow.type)))
  })

  test("nothing is sent if it can't be stored", async () => {
    await expectOk(flow.sendFirst(browser))
    advanceTime(minute)

    // Whatever runs next after hashing stores the code.
    vi.spyOn(Semaphore.prototype, "acquire").mockImplementationOnce(async function (
      this: Semaphore
    ) {
      await this.acquire()

      vi.spyOn(singleSteps, "run").mockRejectedValueOnce(new Error("no connection"))

      vi.spyOn(SQLDatabase.prototype, "transaction").mockRejectedValueOnce(
        new Error("no connection")
      )
    })

    expect(await browser.run(flow.send)).toBe("unexpected_error")
    vi.restoreAllMocks()
    expect(JSON.stringify(app.logs)).toContain("no connection")
    expect(getMessages()).toHaveLength(1)
    await expectOk(verify(app.lastCode(flow.type)))
  })

  test("one that was replaced while it was checked doesn't work", async () => {
    await expectOk(flow.sendFirst(browser))
    const code = app.lastCode(flow.type)
    advanceTime(minute)

    // The action has read the first code by now.
    vi.spyOn(Semaphore.prototype, "acquire").mockImplementationOnce(async function (
      this: Semaphore
    ) {
      await expectOk(browser.run(flow.send))
      await this.acquire()
    })

    expect(await verify(code)).toBe(flow.superseded)
    expect(await app.database.count("verification")).toBeGreaterThan(0)
    const session = (await flow.validate(app, browser)) as Record<string, unknown>
    expect(session.emailAddressVerified || session.phoneNumberVerified).toBeFalsy()
    await expectOk(verify(app.lastCode(flow.type)))
  })

  test("cancelling deletes it", async () => {
    await expectOk(flow.sendFirst(browser))
    await expectOk(browser.run(flow.cancel))
    expect(await app.database.count("verification")).toBe(0)
  })
})
