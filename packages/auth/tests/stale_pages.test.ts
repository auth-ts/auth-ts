import { describe, expect, test } from "vitest"
import {
  actionRules,
  getSessionIdKey,
  type SessionTokenKey,
  sessionTokenCookieNames
} from "../src/action_definitions"
import { actions } from "./helpers/actions"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  getPageSessionIds,
  hour,
  minute,
  newPassword,
  password,
  signUp,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { startEveryFlow } from "./helpers/every_flow"
import { recordSteps } from "./helpers/steps"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"

const everything: TestAppOptions = {
  methods: allMethodsWithOAuth,
  allowPasskeyOnly: true,
  phoneNumber: true,
  username: true,
  twoFactor: { methods: ["email_code", "phone_code", "totp"] },
  applicationActions: ["export_data"],
  logs: { actionResult: true }
}

// The steps that need the ID of what the page shows, and what it's called.
const steps = actions.flatMap((action) =>
  action.sessions.flatMap((key) => {
    const idKey = getSessionIdKey(key)
    return idKey === null ? [] : [{ name: action.name, action, idKey, key }]
  })
)

test("every step after the first needs an ID", () => {
  const others = Object.keys(actionRules).filter(
    (name) => !steps.some((step) => step.name === name)
  )

  // They start something, only use the signed-in session, or have an ID of their own.
  expect(
    others.filter((name) => !/^(start|get|check|set_username$|sign|switch)/.test(name))
  ).toEqual([
    "cancel_passkey_signin",
    "verify_passkey_signin_webauthn_signature",
    "rename_passkey",
    "cancel_application_action",
    "verify_application_action_user_password"
  ])
})

describe.each(steps)("$name", ({ name, action, idKey, key }) => {
  test("leaves what another tab started since then alone", async () => {
    const app = await createTestApp(everything)
    const browser = await startEveryFlow(app, emailAddress)
    const cookies = new Map(browser.cookies)
    const database = recordSteps()
    app.logs.length = 0

    expect(await action.run(browser, { [idKey]: "a" })).toBe("conflict")

    // It isn't an attempt either, because those are counted in the database here.
    expect(database.getSingleSteps()).toEqual([])
    expect(database.getTransactions()).toEqual([])
    expect(browser.setCookies).toEqual([])
    expect(browser.cookies).toEqual(cookies)

    expect(app.logs).toMatchObject([
      { type: "action_error_result", action: name, errorCode: "conflict" }
    ])
  })

  test("needs the ID, with or without a cookie", async () => {
    const app = await createTestApp(everything)
    const browser = app.openBrowser()
    const database = recordSteps()
    const token = `b.${Buffer.alloc(32).toString("base64")}`

    for (const cookie of [undefined, token]) {
      if (cookie !== undefined) {
        browser.cookies.set(`__Host-${sessionTokenCookieNames[key]}`, cookie)
      }

      for (const id of [undefined, null, 1, ["b"], { id: "b" }]) {
        await expect(action.run(browser, { [idKey]: id }), JSON.stringify(id)).rejects.toThrow(
          "Unexpected response status code 400"
        )
      }
    }

    expect(database.getSingleSteps()).toEqual([])
    expect(database.getTransactions()).toEqual([])
    expect(browser.cookies.size).toBe(1)
  })
})

test("starting something returns the IDs of its cookies, and never their tokens", async () => {
  const app = await createTestApp(everything)
  const started = new Set<string>()

  function openBrowser(): Browser {
    const browser = app.openBrowser()
    const { sendAction } = browser

    browser.sendAction = async (name, ...values) => {
      const result = await sendAction(name, ...values)

      if (name.startsWith("start_") && result.ok) {
        started.add(name)
        const ids: Record<string, string> = {}

        for (const [key, cookieName] of Object.entries(sessionTokenCookieNames)) {
          const idKey = getSessionIdKey(key as SessionTokenKey)
          const token = browser.cookies.get(`__Host-${cookieName}`)

          const wasSet = browser.setCookies.some((cookie) =>
            cookie.startsWith(`__Host-${cookieName}=`)
          )

          if (idKey !== null && token !== undefined && wasSet) {
            ids[idKey] = token.split(".")[0]!
          }
        }

        const { authorizationURL: _, ...returned } = result.values as Record<string, unknown>
        expect(Object.keys(ids), name).not.toHaveLength(0)
        expect(returned, name).toEqual(ids)

        for (const token of browser.cookies.values()) {
          expect(JSON.stringify(result), name).not.toContain(token.split(".")[1])
        }
      }

      return result
    }

    return browser
  }

  await startEveryFlow({ ...app, openBrowser }, emailAddress)

  expect([...started].sort()).toEqual(
    // Its attempt has its own ID, and no cookie.
    Object.keys(actionRules)
      .filter((name) => name.startsWith("start_") && name !== "start_passkey_signin")
      .sort()
  )
})

// Two tabs of one browser. The second one starts the same thing again, for someone else.
const flows: Record<
  string,
  {
    start: (browser: Browser, other: boolean) => ReturnType<Browser["sendAction"]>
    idKey: string
    verify: (app: TestApp, browser: Browser, ids: object) => Promise<string>
    verifyWrongCode: (browser: Browser, ids: object) => Promise<string>
    cancel: (browser: Browser, ids: object) => Promise<string>
    invalid: string
  }
> = {
  signup: {
    start: (browser, other) =>
      browser.sendAction("start_signup", {
        emailAddress: other ? "b@example.com" : "a@example.com"
      }),
    idKey: "signupSessionId",
    verify: (app, browser, ids) =>
      browser.run("verify_signup_email_address_verification_code", {
        ...ids,
        verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
      }),
    verifyWrongCode: (browser, ids) =>
      browser.run("verify_signup_email_address_verification_code", {
        ...ids,
        verificationCode: "A"
      }),
    cancel: (browser, ids) => browser.run("cancel_signup", ids),
    invalid: "invalid_signup_session_token"
  },
  email_code_signin: {
    start: (browser) => browser.sendAction("start_email_code_signin", { emailAddress }),
    idKey: "emailCodeSigninSessionId",
    verify: (app, browser, ids) =>
      browser.run("verify_email_code_signin_email_code", {
        ...ids,
        emailCode: app.lastCode("sendSigninEmailCode")
      }),
    verifyWrongCode: (browser, ids) =>
      browser.run("verify_email_code_signin_email_code", { ...ids, emailCode: "A" }),
    cancel: (browser, ids) => browser.run("cancel_email_code_signin", ids),
    invalid: "invalid_email_code_signin_session_token"
  },
  phone_code_signin: {
    start: (browser) => browser.sendAction("start_phone_code_signin", { phoneNumber }),
    idKey: "phoneCodeSigninSessionId",
    verify: (app, browser, ids) =>
      browser.run("verify_phone_code_signin_phone_code", {
        ...ids,
        phoneCode: app.lastCode("sendSigninPhoneCode")
      }),
    verifyWrongCode: (browser, ids) =>
      browser.run("verify_phone_code_signin_phone_code", { ...ids, phoneCode: "x" }),
    cancel: (browser, ids) => browser.run("cancel_phone_code_signin", ids),
    invalid: "invalid_phone_code_signin_session_token"
  },
  password_reset: {
    start: (browser) => browser.sendAction("start_password_reset", { emailAddress }),
    idKey: "passwordResetSessionId",
    verify: (app, browser, ids) =>
      browser.run("verify_password_reset_email_code", {
        ...ids,
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      }),
    verifyWrongCode: (browser, ids) =>
      browser.run("verify_password_reset_email_code", { ...ids, emailCode: "A" }),
    cancel: (browser, ids) => browser.run("cancel_password_reset", ids),
    invalid: "invalid_password_reset_session_token"
  },
  two_factor_verification: {
    start: (browser) => browser.sendAction("sign_in", { emailAddress, password }) as never,
    idKey: "twoFactorVerificationSessionId",
    async verify(app, browser, ids) {
      await expectOk(browser.run("issue_two_factor_verification_email_code", ids))

      return await browser.run("verify_two_factor_verification_email_code", {
        ...ids,
        emailCode: app.lastCode("sendTwoFactorEmailCode")
      })
    },
    verifyWrongCode: (browser, ids) =>
      browser.run("verify_two_factor_verification_email_code", { ...ids, emailCode: "A" }),
    cancel: (browser, ids) => browser.run("cancel_two_factor_verification", ids),
    invalid: "invalid_two_factor_verification_session_token"
  }
}

describe.each(Object.entries(flows))("two tabs in one browser: %s", (name, flow) => {
  async function setup(options: TestAppOptions = {}) {
    const app = await createTestApp({
      methods: ["password", "signinCode"],
      phoneNumber: true,
      twoFactor: { methods: ["email_code"] },
      ...options
    })

    const owner = app.openBrowser()
    await signUp(app, owner)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)

    if (name === "two_factor_verification") {
      await setTwoFactorMethods(app, ["email_code"])
    }

    const browser = app.openBrowser()

    async function start(other = false): Promise<Record<string, string>> {
      // Texts and emails can only be sent so often.
      advanceTime(minute)
      const result = (await flow.start(browser, other)) as any
      const id = result.ok ? result.values[flow.idKey] : result[flow.idKey]
      expect(id).toBe(getPageSessionIds(browser)[flow.idKey])
      expect(id).toMatch(/^[a-z2-9]+$/)
      return { [flow.idKey]: id }
    }

    return { app, browser, start }
  }

  test("the first one can't guess, finish or cancel for the second one", async () => {
    const { app, browser, start } = await setup()
    const first = await start()
    const second = await start(true)
    expect(second).not.toEqual(first)
    const cookies = new Map(browser.cookies)

    // More than the number of guesses that an attempt allows.
    for (let i = 0; i < 12; i++) {
      expect(await flow.verifyWrongCode(browser, first)).toBe("conflict")
    }

    expect(await flow.cancel(browser, first)).toBe("conflict")
    expect(browser.cookies).toEqual(cookies)
    await expectOk(flow.verify(app, browser, second))
  })

  test("cancelling the second one works, and leaves nothing for the first one", async () => {
    const { browser, start } = await setup()
    const first = await start()
    const second = await start(true)
    await expectOk(flow.cancel(browser, second))
    expect(browser.cookies.size).toBe(0)
    expect(await flow.cancel(browser, first)).toBe(flow.invalid)
    expect(await flow.verifyWrongCode(browser, second)).toBe(flow.invalid)
  })

  test("an expired one still says so, unless there is a newer one", async () => {
    const { app, browser, start } = await setup()
    const first = await start()
    const cookies = new Map(browser.cookies)
    advanceTime(2 * hour)
    expect(await flow.verifyWrongCode(browser, first)).toBe(flow.invalid)
    expect(browser.cookies.size).toBe(0)
    cookies.forEach((value, cookie) => browser.cookies.set(cookie, value))
    const second = await start(true)
    expect(await flow.verifyWrongCode(browser, first)).toBe("conflict")
    await expectOk(flow.verify(app, browser, second))
  })

  test("without staying signed in, only the second one's choice counts", async () => {
    const { browser, start } = await setup()
    const first = await start()
    const [cookie, token] = [...browser.cookies][0]!
    browser.cookies.set(cookie, `${token}.temporary`)
    expect(await flow.cancel(browser, { [flow.idKey]: "a" })).toBe("conflict")
    expect(browser.cookies.get(cookie)).toBe(`${token}.temporary`)
    await expectOk(flow.cancel(browser, first))
  })
})

test("the ID stays the same when a sign-up's code is sent again", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const result = await browser.sendAction("start_signup", { emailAddress })
  const { signupSessionId } = result.ok ? result.values : expect.fail()
  const oldCode = app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
  advanceTime(minute)

  await expectOk(browser.run("send_signup_email_address_verification_code", { signupSessionId }))
  const verificationCode = app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
  expect(verificationCode).not.toBe(oldCode)

  expect(
    await browser.run("verify_signup_email_address_verification_code", {
      signupSessionId,
      verificationCode: oldCode
    })
  ).toBe("incorrect_verification_code")

  await expectOk(
    browser.run("verify_signup_email_address_verification_code", {
      signupSessionId,
      verificationCode
    })
  )

  await expectOk(browser.run("set_signup_password", { signupSessionId, password }))
})

test("signing in without staying signed in takes the ID from the start", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  const browser = app.openBrowser()

  const result = await browser.sendAction("start_email_code_signin", {
    emailAddress,
    rememberMe: false
  })

  const { emailCodeSigninSessionId } = result.ok ? result.values : expect.fail()
  const [token] = [...browser.cookies.values()]
  expect(token).toMatch(/\.temporary$/)
  expect(emailCodeSigninSessionId).toBe(token!.split(".")[0])

  await expectOk(
    browser.run("verify_email_code_signin_email_code", {
      emailCodeSigninSessionId,
      emailCode: app.lastCode("sendSigninEmailCode")
    })
  )

  browser.close()
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token_not_remembered"])
})

test("a page of a replaced step says so even after signing out", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_account_deletion"))
  browser.cookies.delete("__Host-session_token")
  const cookies = new Map(browser.cookies)
  const accountDeletionSessionId = "a"

  expect(await browser.run("cancel_account_deletion", { accountDeletionSessionId })).toBe(
    "conflict"
  )

  expect(browser.cookies).toEqual(cookies)
  expect(await browser.run("cancel_account_deletion")).toBe("invalid_session_token")
})

describe("a change and its identity check", () => {
  async function setup() {
    const app = await createTestApp({ methods: ["password", "signinCode"], phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)

    async function start(
      action: "start_email_address_update" | "start_phone_number_update"
    ): Promise<{ change: Record<string, string>; identityVerificationSessionId: string }> {
      const result = await browser.sendAction(action)
      const { identityVerificationSessionId, ...change } = result.ok ? result.values : expect.fail()
      return { change, identityVerificationSessionId: identityVerificationSessionId! }
    }

    async function verifyIdentity(identityVerificationSessionId: string): Promise<string> {
      const issued = await browser.run("issue_identity_verification_email_code", {
        identityVerificationSessionId
      })

      return issued === "ok"
        ? await browser.run("verify_identity_verification_email_code", {
            identityVerificationSessionId,
            emailCode: app.lastCode("sendIdentityVerificationEmailCode")
          })
        : issued
    }

    return { app, browser, start, verifyIdentity }
  }

  const identityCookie = `__Host-${sessionTokenCookieNames.identityVerificationSessionToken}`

  test("have IDs of their own", async () => {
    const { browser, start, verifyIdentity } = await setup()
    const { change, identityVerificationSessionId } = await start("start_email_address_update")
    expect(Object.values(change)).not.toContain(identityVerificationSessionId)
    const [id] = Object.values(change)
    expect(await verifyIdentity(id!)).toBe("conflict")

    const values = { newEmailAddress: "new@example.com" }

    expect(
      await browser.run("set_email_address_update_new_email_address", {
        ...values,
        emailAddressUpdateSessionId: identityVerificationSessionId
      })
    ).toBe("conflict")

    await expectOk(verifyIdentity(identityVerificationSessionId))

    await expectOk(
      browser.run("set_email_address_update_new_email_address", { ...values, ...change })
    )
  })

  test("the password for one change keeps the identity check of another", async () => {
    const { app, browser, start, verifyIdentity } = await setup()
    const email = await start("start_email_address_update")
    const phone = await start("start_phone_number_update")
    const token = browser.cookies.get(identityCookie)

    // The cookie is about the phone number now.
    expect(await verifyIdentity(email.identityVerificationSessionId)).toBe("conflict")

    expect(
      await browser.run("cancel_identity_verification", {
        identityVerificationSessionId: email.identityVerificationSessionId
      })
    ).toBe("conflict")

    await expectOk(
      browser.run("verify_email_address_update_user_password", { ...email.change, password })
    )

    expect(browser.cookies.get(identityCookie)).toBe(token)
    await expectOk(verifyIdentity(phone.identityVerificationSessionId))
    expect(browser.cookies.has(identityCookie)).toBe(false)

    await expectOk(browser.run("cancel_email_address_update", email.change))
    await expectOk(browser.run("cancel_phone_number_update", phone.change))
    expect(await app.database.count("verification")).toBe(0)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("the password for a change ends its own identity check behind another one's cookie", async () => {
    const { app, browser, start } = await setup()
    const email = await start("start_email_address_update")
    const { identityVerificationSessionId } = email

    await expectOk(
      browser.run("issue_identity_verification_email_code", { identityVerificationSessionId })
    )

    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
    const token = browser.cookies.get(identityCookie)!
    await start("start_phone_number_update")
    const newerToken = browser.cookies.get(identityCookie)!

    await expectOk(
      browser.run("verify_email_address_update_user_password", { ...email.change, password })
    )

    // Both changes and the phone number's identity check. The email code is gone too.
    expect(await app.database.count("verification")).toBe(3)
    expect(browser.cookies.get(identityCookie)).toBe(newerToken)

    // A request that was still running when the other change started.
    for (const [action, values] of [
      ["issue_identity_verification_email_code", {}],
      ["verify_identity_verification_email_code", { emailCode }],
      ["cancel_identity_verification", {}]
    ] as const) {
      browser.cookies.set(identityCookie, token)

      expect(await browser.run(action, { identityVerificationSessionId, ...values })).toBe(
        "invalid_identity_verification_session_token"
      )
    }

    expect(await app.database.count("verification")).toBe(3)
  })

  test("the password for a change ends its own identity check", async () => {
    const { app, browser, start } = await setup()
    const { change } = await start("start_email_address_update")

    await expectOk(
      browser.run("verify_email_address_update_user_password", { ...change, password })
    )

    expect(browser.cookies.has(identityCookie)).toBe(false)
    expect(await app.database.count("verification")).toBe(1)
  })

  test("have one ID if passwords are the only method", async () => {
    const app = await createTestApp({ methods: ["password"] })
    const browser = app.openBrowser()
    await signUp(app, browser)
    const result = await browser.sendAction("start_email_address_update")
    const { emailAddressUpdateSessionId } = getPageSessionIds(browser)

    expect(result).toEqual({
      ok: true,
      requestId: expect.any(String),
      values: { emailAddressUpdateSessionId }
    })

    // Left over from before the other methods were turned off.
    browser.cookies.set(identityCookie, `a.${Buffer.alloc(32).toString("base64")}`)
    await expectOk(browser.run("verify_email_address_update_user_password", { password }))
    expect(browser.cookies.has(identityCookie)).toBe(false)
  })

  // A slow response can leave the cookies of two attempts next to each other.
  test("cancelling an identity check keeps a newer change", async () => {
    const { browser, start } = await setup()
    const first = await start("start_email_address_update")
    const identityToken = browser.cookies.get(identityCookie)!
    const second = await start("start_email_address_update")
    const cookies = new Map(browser.cookies)
    browser.cookies.set(identityCookie, identityToken)

    await expectOk(
      browser.run("cancel_identity_verification", {
        identityVerificationSessionId: first.identityVerificationSessionId
      })
    )

    cookies.delete(identityCookie)
    expect(browser.cookies).toEqual(cookies)

    await expectOk(
      browser.run("verify_email_address_update_user_password", { ...second.change, password })
    )
  })
})

describe("the second step", () => {
  async function setup() {
    const app = await createTestApp({
      methods: ["password", "signinCode"],
      phoneNumber: true,
      twoFactor: { methods: ["phone_code"] }
    })

    await signUp(app, app.openBrowser())
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await setTwoFactorMethods(app, ["phone_code"])
    return { app, browser: app.openBrowser() }
  }

  async function startReset(app: TestApp, browser: Browser) {
    const result = await browser.sendAction("start_password_reset", { emailAddress })
    const { passwordResetSessionId } = result.ok ? result.values : expect.fail()

    const verified = await browser.sendAction("verify_password_reset_email_code", {
      passwordResetSessionId,
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })

    if (verified.ok || verified.errorCode !== "two_factor_required") {
      throw new Error("expected the second step")
    }

    const { twoFactorVerificationSessionId } = verified

    expect(verified).toEqual({
      ok: false,
      requestId: expect.any(String),
      errorCode: "two_factor_required",
      twoFactorVerificationSessionId: getPageSessionIds(browser).twoFactorVerificationSessionId
    })

    return { passwordResetSessionId, twoFactorVerificationSessionId }
  }

  test("of a password reset has its own ID, and the reset keeps its own", async () => {
    const { app, browser } = await setup()
    const ids = await startReset(app, browser)
    const { twoFactorVerificationSessionId, passwordResetSessionId } = ids
    expect(twoFactorVerificationSessionId).not.toBe(passwordResetSessionId)

    await expectOk(
      browser.run("issue_two_factor_verification_phone_code", { twoFactorVerificationSessionId })
    )

    await expectOk(
      browser.run("verify_two_factor_verification_phone_code", {
        twoFactorVerificationSessionId,
        phoneCode: app.lastCode("sendTwoFactorPhoneCode")
      })
    )

    const values = { newPassword }

    expect(
      await browser.run("set_password_reset_new_password", {
        ...values,
        passwordResetSessionId: twoFactorVerificationSessionId
      })
    ).toBe("conflict")

    await expectOk(
      browser.run("set_password_reset_new_password", { ...values, passwordResetSessionId })
    )
  })

  test("of a password reset ends with it, unless there is a newer one", async () => {
    const { app, browser } = await setup()
    const cookie = `__Host-${sessionTokenCookieNames.passwordResetSessionToken}`
    const { twoFactorVerificationSessionId } = await startReset(app, browser)

    await expectOk(
      browser.run("cancel_two_factor_verification", { twoFactorVerificationSessionId })
    )

    expect(browser.cookies.size).toBe(0)

    const first = await startReset(app, browser)
    await expectOk(browser.run("start_password_reset", { emailAddress }))
    const token = browser.cookies.get(cookie)

    await expectOk(
      browser.run("cancel_two_factor_verification", {
        twoFactorVerificationSessionId: first.twoFactorVerificationSessionId
      })
    )

    expect([...browser.cookies]).toEqual([[cookie, token]])

    expect(
      await browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")
  })

  test("other errors have no ID", async () => {
    const { browser } = await setup()

    expect(await browser.sendAction("sign_in", { emailAddress, password: "wrong" })).toEqual({
      ok: false,
      requestId: expect.any(String),
      errorCode: "incorrect_password"
    })
  })
})
